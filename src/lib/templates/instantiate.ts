/**
 * Instanciation d'un template en markdown interpolé — partagé par l'action de
 * workflow `create_document`. Charge le template (builtin par préfixe
 * `builtin_`, sinon table `templates`), en extrait le markdown et y substitue
 * les placeholders du contexte d'exécution ({{user.*}}, {{space.id}}, ...).
 *
 * Siloing : le template doit appartenir à l'organisation de l'espace cible
 * (`spaceId`, obligatoire pour un template DB) ; un template non-global ne
 * s'instancie que depuis son espace. Sinon introuvable (pas de leak).
 */
import { db } from "@/lib/db";
import { templates, spaces } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { isTemplateInOrg } from "@/lib/templates/org-scope";
import { getBuiltinTemplateById } from "@/lib/templates/builtin";
import { interpolate, type InterpolationPayload } from "@/lib/automations/interpolate";

/** Levée quand le template est introuvable (ou hors périmètre d'espace). */
export class TemplateNotFoundError extends Error {
  constructor(public readonly templateId: string) {
    super(`Template introuvable : ${templateId}`);
    this.name = "TemplateNotFoundError";
  }
}

export interface InstantiatedTemplate {
  name: string;
  markdown: string;
}

export async function instantiateTemplate(
  templateId: string,
  ctx: InterpolationPayload,
  opts: { spaceId?: string; extra?: Record<string, string> } = {}
): Promise<InstantiatedTemplate> {
  if (templateId.startsWith("builtin_")) {
    const builtin = getBuiltinTemplateById(templateId);
    if (!builtin) throw new TemplateNotFoundError(templateId);
    return {
      name: builtin.name,
      markdown: interpolate(builtin.content.markdown ?? "", ctx, opts.extra),
    };
  }

  const [tpl] = await db
    .select()
    .from(templates)
    .where(eq(templates.id, templateId))
    .limit(1);
  if (!tpl) throw new TemplateNotFoundError(templateId);

  // Cloisonnement d'organisation (R5) : fail-closed sans espace ou sans org.
  if (!opts.spaceId) throw new TemplateNotFoundError(templateId);
  const [space] = await db
    .select({ organizationId: spaces.organizationId })
    .from(spaces)
    .where(eq(spaces.id, opts.spaceId))
    .limit(1);
  if (!isTemplateInOrg(tpl, space?.organizationId ?? null)) {
    throw new TemplateNotFoundError(templateId);
  }

  // Siloing : un template d'espace ne s'instancie que depuis cet espace.
  if (!tpl.isGlobal && tpl.spaceId !== opts.spaceId) {
    throw new TemplateNotFoundError(templateId);
  }

  const content = (tpl.content ?? {}) as { markdown?: string };
  return {
    name: tpl.name,
    markdown: interpolate(content.markdown ?? "", ctx, opts.extra),
  };
}
