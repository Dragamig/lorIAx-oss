import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { aiProviders } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth/get-user";
import {
  canCrossOrgBoundary,
  hasGlobalRole,
  INSTANCE_ADMIN_ONLY_MESSAGE,
} from "@/lib/auth/rbac";
import { randomUUID } from "crypto";
import { encrypt } from "@/lib/crypto";
import { secretContext } from "@/lib/crypto-format";
import { externalUrlSchema } from "@/lib/security/url-schema";
import { parseJson } from "@/lib/api/parse-json";
import { auditSecurity } from "@/lib/audit/security-events";
import { z } from "zod";
import type { UserRole } from "@/types";
import {
  defaultScopeFilter,
  requireRequestOrg,
  resolveProviderScope,
  visibleProvidersFilter,
} from "./scope";

/**
 * Contrôle de forme de l'adresse de base d'un fournisseur (ADR-078).
 *
 * `apiBaseUrl` était accepté tel quel, puis dormait en base jusqu'à ce qu'un
 * consommateur l'appelle : la détection de modèles par identifiant de
 * fournisseur, restée au rôle `admin`, suffisait alors à faire émettre une
 * requête sortante vers la cible choisie et à en relayer le résultat. Réserver
 * les routes qui prennent une URL dans le CORPS à `super_admin` ne fermait donc
 * que la moitié du chemin : le contournement se faisait en deux temps, création
 * puis détection.
 *
 * On ne refuse PAS les adresses privées : pointer un Ollama du réseau local est
 * l'usage normal de LorIAx auto-hébergé, et le lot 2 a explicitement conservé
 * les cibles internes pour les routes d'administration d'IA. Ce qui est refusé
 * ici, c'est tout ce qui n'est pas une adresse http(s) analysable, et c'est
 * `detect-models` qui ferme le canal de retour à l'émission.
 */
const providerBaseUrlSchema = externalUrlSchema(2048, {
  allowPrivateTargets: true,
});

/** `null` si l'adresse est acceptable, sinon la réponse de refus. */
function rejectInvalidBaseUrl(apiBaseUrl: unknown): NextResponse | null {
  if (apiBaseUrl === undefined || apiBaseUrl === null || apiBaseUrl === "") {
    return null;
  }
  const parsed = providerBaseUrlSchema.safeParse(apiBaseUrl);
  if (parsed.success) return null;
  return NextResponse.json(
    { error: "URL de base invalide : seules les adresses http ou https sont acceptées" },
    { status: 400 }
  );
}

const uuid = z.string().uuid();
const hexColor = z.string().max(7).nullable();

/** Champs modifiables d'un fournisseur (liste blanche, ASVS V2.2.1). */
const providerFields = {
  name: z.string().min(1).max(100),
  displayName: z.string().min(1).max(255),
  connectorType: z.enum(["anthropic", "openai_compatible", "mistral"]),
  apiBaseUrl: z.string().max(512).nullable(),
  apiKeyEnc: z.string().max(1024).nullable(),
  defaultModel: z.string().max(255).nullable(),
  pricing: z.record(z.string(), z.unknown()).nullable(),
  icon: z.string().max(50).nullable(),
  color: hexColor,
  config: z.record(z.string(), z.unknown()),
  /** Nature du fournisseur : « local » ouvre l'accès aux documents confidentiels (V14.2.3). */
  locality: z.enum(["local", "cloud"]),
  // Ignoré côté serveur : le tenant vient de la requête, jamais du corps.
  organizationId: z.string().nullable(),
};

const createProviderSchema = z
  .object({ ...providerFields, scope: z.literal("instance") })
  .partial()
  .required({ name: true, displayName: true })
  .strict();

const patchProviderSchema = z
  .object({
    ...providerFields,
    id: uuid,
    isEnabled: z.boolean(),
    isDefault: z.boolean(),
  })
  .partial()
  .required({ id: true })
  .strict();

const deleteProviderSchema = z.object({ id: uuid }).strict();

export async function GET() {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }

  const org = await requireRequestOrg(user);
  if (!org.ok) return org.response;

  const providers = await db
    .select({
      id: aiProviders.id,
      name: aiProviders.name,
      displayName: aiProviders.displayName,
      connectorType: aiProviders.connectorType,
      apiBaseUrl: aiProviders.apiBaseUrl,
      defaultModel: aiProviders.defaultModel,
      isEnabled: aiProviders.isEnabled,
      isDefault: aiProviders.isDefault,
      pricing: aiProviders.pricing,
      icon: aiProviders.icon,
      color: aiProviders.color,
      locality: aiProviders.locality,
      config: aiProviders.config,
      organizationId: aiProviders.organizationId,
      createdAt: aiProviders.createdAt,
    })
    .from(aiProviders)
    .where(visibleProvidersFilter(org.orgId))
    .orderBy(aiProviders.displayName);

  return NextResponse.json(providers);
}

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }

  const org = await requireRequestOrg(user);
  if (!org.ok) return org.response;

  const parsedBody = await parseJson(request, createProviderSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.data;
  const {
    name,
    displayName,
    connectorType,
    apiBaseUrl,
    apiKeyEnc,
    defaultModel,
    pricing,
    icon,
    color,
    config,
    locality,
    scope,
  } = body;

  if (!name || !displayName) {
    return NextResponse.json(
      { error: "Nom et nom d'affichage requis" },
      { status: 400 }
    );
  }

  const urlRefus = rejectInvalidBaseUrl(apiBaseUrl);
  if (urlRefus) return urlRefus;

  // `locality: local` ouvre les adresses privées aux appels sortants
  // (embeddings, reclassement) : réglage d'instance, jamais d'un admin d'organisation.
  if (locality === "local" && !canCrossOrgBoundary(user.globalRole as UserRole)) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }

  /**
   * Portée instance à la création (`scope: "instance"`).
   *
   * Le cloisonnement estampillait systématiquement l'organisation de la
   * requête, si bien que plus aucun verbe ne permettait de créer une ligne
   * `organization_id IS NULL`, alors que le module de portée et le résolveur
   * de fournisseur bâtissent toute leur logique sur l'existence de telles
   * lignes : une instance neuve devenait impossible à doter d'un fournisseur
   * partagé. Conformément au corollaire de l'ADR-079, la portée instance se
   * règle par le rôle, et jamais par défaut : il faut la demander
   * explicitement, et être administrateur d'instance.
   */
  let organizationId: string | null = org.orgId;
  if (scope === "instance") {
    if (!canCrossOrgBoundary(user.globalRole as UserRole)) {
      return NextResponse.json(
        { error: INSTANCE_ADMIN_ONLY_MESSAGE },
        { status: 403 }
      );
    }
    organizationId = null;
  }

  const newProviderId = randomUUID();
  const [provider] = await db
    .insert(aiProviders)
    .values({
      name,
      displayName,
      connectorType: connectorType || "openai_compatible",
      apiBaseUrl: apiBaseUrl || null,
      id: newProviderId,
      apiKeyEnc: apiKeyEnc ? encrypt(apiKeyEnc, secretContext("ai_providers", "api_key_enc", newProviderId)) : null,
      defaultModel: defaultModel || null,
      pricing: pricing || null,
      icon: icon || null,
      color: color || null,
      config: config || {},
      locality: locality ?? "cloud",
      // Le tenant du fournisseur vient de la requête, jamais du corps.
      organizationId,
    })
    // Projection explicite : jamais `apiKeyEnc` dans la réponse.
    .returning({
      id: aiProviders.id,
      name: aiProviders.name,
      displayName: aiProviders.displayName,
      apiBaseUrl: aiProviders.apiBaseUrl,
      defaultModel: aiProviders.defaultModel,
      isEnabled: aiProviders.isEnabled,
      isDefault: aiProviders.isDefault,
      config: aiProviders.config,
      connectorType: aiProviders.connectorType,
      pricing: aiProviders.pricing,
      icon: aiProviders.icon,
      color: aiProviders.color,
      locality: aiProviders.locality,
      organizationId: aiProviders.organizationId,
      createdAt: aiProviders.createdAt,
      updatedAt: aiProviders.updatedAt,
    });

  if (locality === "local") {
    auditSecurity("ai_provider_locality_changed", {
      userId: user.id,
      result: "success",
      request,
      details: { providerId: provider?.id, from: null, to: "local" },
    });
  }

  return NextResponse.json(provider, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }

  const parsedBody = await parseJson(request, patchProviderSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const { id, organizationId: _ignoredOrgId, ...updates } = parsedBody.data;

  if (!id) {
    return NextResponse.json({ error: "ID requis" }, { status: 400 });
  }

  // Contrôle de forme AVANT la résolution de portée : une adresse refusée ne
  // doit jamais être stockée, quel que soit le fournisseur visé.
  const urlRefus = rejectInvalidBaseUrl(updates.apiBaseUrl);
  if (urlRefus) return urlRefus;

  const scope = await resolveProviderScope(user, id, true);
  if (!scope.ok) return scope.response;

  // Un fournisseur `local` ouvre les adresses privées : un admin d'organisation ne
  // peut modifier ni son adresse de base ni sa nature (seulement un super_admin).
  if (
    !canCrossOrgBoundary(user.globalRole as UserRole) &&
    (updates.apiBaseUrl !== undefined || updates.locality !== undefined)
  ) {
    const [existing] = await db
      .select({ locality: aiProviders.locality, apiBaseUrl: aiProviders.apiBaseUrl })
      .from(aiProviders)
      .where(eq(aiProviders.id, id))
      .limit(1);
    // Passer à `local` est réservé ; renvoyer `local` sur un fournisseur déjà local n'est pas un changement.
    if (updates.locality === "local" && existing?.locality !== "local") {
      return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
    }
    if (
      existing?.locality === "local" &&
      ((updates.apiBaseUrl !== undefined && (updates.apiBaseUrl || null) !== existing.apiBaseUrl) ||
        (updates.locality !== undefined && updates.locality !== existing.locality))
    ) {
      return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
    }
  }

  // Changement de nature : il ouvre (ou ferme) l'accès aux documents
  // confidentiels, donc il est journalisé avec l'ancienne et la nouvelle valeur.
  if (updates.locality !== undefined) {
    const [current] = await db
      .select({ locality: aiProviders.locality })
      .from(aiProviders)
      .where(eq(aiProviders.id, id))
      .limit(1);
    if (current && current.locality !== updates.locality) {
      auditSecurity("ai_provider_locality_changed", {
        userId: user.id,
        result: "success",
        request,
        details: { providerId: id, from: current.locality, to: updates.locality },
      });
    }
  }

  // Chiffrer la clé API si fournie
  if (updates.apiKeyEnc) {
    updates.apiKeyEnc = encrypt(updates.apiKeyEnc, secretContext("ai_providers", "api_key_enc", id));
  }

  // Si on active "isDefault", désactiver les autres de la même portée.
  if (updates.isDefault) {
    await db
      .update(aiProviders)
      .set({ isDefault: false })
      .where(defaultScopeFilter(scope.provider.organizationId));
  }

  await db.update(aiProviders).set(updates).where(eq(aiProviders.id, id));

  return NextResponse.json({ success: true });
}

export async function DELETE(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }

  const parsedBody = await parseJson(request, deleteProviderSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const { id } = parsedBody.data;

  const scope = await resolveProviderScope(user, id, true);
  if (!scope.ok) return scope.response;

  await db.delete(aiProviders).where(eq(aiProviders.id, id));

  return NextResponse.json({ success: true });
}
