/**
 * Action « send_email » — envoie un email dont l'objet/corps/destinataire sont
 * interpolés depuis le contexte. Le HTML est sanitizé et le destinataire est
 * re-validé après interpolation (empêche un placeholder de détourner l'envoi).
 */
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { organizationMembers } from "@/lib/db/schema-org";
import { orgIdForAutomation } from "@/lib/ai/org-scope";
import { escapeHtml } from "@/lib/email/templates/base-layout";
import { sendEmail } from "@/lib/email/send";
import { interpolate } from "@/lib/automations/interpolate";
import { isExternalContext } from "@/lib/automations/external-provenance";
import { sanitizeAutomationEmailHtml } from "@/lib/mailing/compose";
import type { ActionDefinition, AutomationRow, ExecutionContext } from "./types";

const configSchema = z
  .object({
    // Destinataire littéral/interpolé (email). Alternative à `toUserId`.
    // Optionnel (l'alternative toUserId peut être utilisée seule), mais s'il
    // est fourni et non vide, doit être une adresse email valide — sauf s'il
    // contient un placeholder d'interpolation ({{...}}), résolu à l'exécution
    // et re-validé après interpolation (cf. execute ci-dessous).
    to: z
      .string()
      .optional()
      .refine((v) => !v || v.includes("{{") || z.string().email().safeParse(v).success, {
        message: "Adresse email invalide (to)",
      }),
    // Destinataire par id utilisateur (interpolable, ex. `{{user.id}}`) : son
    // email est chargé en base et prime sur `to`.
    toUserId: z.string().optional(),
    subject: z.string().min(1).max(998),
    html: z.string().max(100_000).optional(),
    text: z.string().max(100_000).optional(),
    // Accusé de réception : l'auteur déclare qu'un destinataire issu de données
    // externes (formulaire, webhook) peut être étranger à l'organisation.
    allowExternalRecipient: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.to) || Boolean(d.toUserId), {
    message: "Destinataire requis (to ou toUserId)",
  })
  .refine((d) => Boolean(d.html) || Boolean(d.text), {
    message: "Corps de l'email requis (html ou text)",
  });

/** Assainit le HTML d'email via le profil « automatisme » de sanitize-html. */
export function sanitizeEmailHtml(html: string): string {
  return sanitizeAutomationEmailHtml(html);
}

/** Validation, interpolation et résolution du destinataire (lecture seule). */
async function prepare(
  actionConfig: Record<string, unknown>,
  automation: Pick<AutomationRow, "spaceId" | "databaseId">,
  ctx: ExecutionContext
) {
  const cfg = (actionConfig ?? {}) as {
    to?: string;
    toUserId?: string;
    subject?: string;
    html?: string;
    text?: string;
    allowExternalRecipient?: boolean;
  };
  if (!cfg.to && !cfg.toUserId) throw new Error("Destinataire de l'email manquant");
  if (!cfg.subject) throw new Error("Objet de l'email manquant");
  if (!cfg.html && !cfg.text) throw new Error("Corps de l'email manquant");

  // Les valeurs substituées sont des données : échappées dans le HTML (une
  // variable de webhook ne peut pas injecter de balise), sans saut de ligne
  // dans l'objet (injection d'en-tête).
  const html = sanitizeEmailHtml(interpolate(cfg.html ?? cfg.text ?? "", ctx, undefined, escapeHtml));
  const text = cfg.text ? interpolate(cfg.text, ctx) : undefined;
  const subject = interpolate(cfg.subject, ctx, undefined, (v) => v.replace(/[\r\n]+/g, " "));

  // `toUserId` (interpolé) prime : on résout l'email en base. Sinon `to`.
  let to: string;
  if (cfg.toUserId) {
    const userId = interpolate(cfg.toUserId, ctx);
    if (!z.string().uuid().safeParse(userId).success) {
      throw new Error("Destinataire (toUserId) invalide après interpolation");
    }
    const [u] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!u?.email) throw new Error("Destinataire (toUserId) introuvable");
    to = u.email;
  } else {
    to = interpolate(cfg.to ?? "", ctx);
  }

  // Re-validation post-interpolation : empêche un placeholder {{cells.x}} de
  // détourner le destinataire (relais email arbitraire).
  const emailParse = z.string().email().safeParse(to);
  if (!emailParse.success) {
    throw new Error("Destinataire d'email invalide après interpolation");
  }

  // Données externes : webhook entrant, ou ligne écrite par un automatisme
  // webhook (la marque suit la ligne, quel que soit le déclencheur suivant).
  // Un destinataire dérivé de ces données doit être membre de l'organisation
  // (V2.3.2, item 49), sauf déclaration explicite de l'auteur (accusé de
  // réception). Fermé par défaut si l'organisation est indéterminée.
  // Une adresse littérale écrite par l'auteur reste libre.
  const dynamicRecipient = Boolean(cfg.toUserId ? cfg.toUserId.includes("{{") : cfg.to?.includes("{{"));
  if (dynamicRecipient && !cfg.allowExternalRecipient && (await isExternalContext(ctx))) {
    const orgId = await orgIdForAutomation(automation);
    if (!orgId) throw new Error("Destinataire refusé : organisation indéterminée");
    const [member] = await db
      .select({ userId: organizationMembers.userId })
      .from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(and(eq(organizationMembers.organizationId, orgId), eq(users.email, emailParse.data)))
      .limit(1);
    if (!member) {
      throw new Error(
        "Destinataire refusé : il n'appartient pas à l'organisation. Pour un accusé de réception, cochez « Autoriser un destinataire externe » sur l'action."
      );
    }
  }
  return { to: emailParse.data, subject, html, text };
}

export const sendEmailAction: ActionDefinition = {
  type: "send_email",
  configSchema,
  async execute(actionConfig, automation, ctx) {
    const mail = await prepare(actionConfig, automation, ctx);
    const result = await sendEmail(mail);
    if (!result.success) {
      throw new Error(result.error ?? "Échec de l'envoi d'email");
    }
  },
  async simulate(actionConfig, automation, ctx) {
    const { to, subject } = await prepare(actionConfig, automation, ctx);
    return { emailSent: { to, subject }, simulated: true };
  },
};
