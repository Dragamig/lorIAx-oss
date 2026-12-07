import { db } from "@/lib/db";
import { documents, spaces } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authenticateApiRequest, requireScope } from "@/lib/api/auth-api";
import { apiSuccess, apiError } from "@/lib/api/response";
import { checkSpaceWriteAccess } from "@/lib/auth/check-access";
import { isClassificationAllowed } from "@/lib/auth/classification";
import type { ClassificationLevel } from "@/types";
import { createDocument, SpaceNotFoundError, ParentNotFoundError } from "@/lib/documents/create-document";
import { validateParentInSpace } from "@/lib/documents/parent-guard";
import { createFolder } from "@/lib/documents/create-folder";
import { validateContentJson, ContentJsonError } from "@/lib/editor/validate-content-json";
import { checkDatabaseBlocksAccess } from "@/lib/databases/api-document-blocks";
import logger from "@/lib/logger";
import slugify from "slugify";
import { z } from "zod";
import { NextResponse } from "next/server";

const MAX_BODY_BYTES = 1024 * 1024;

const createSchema = z.object({
  spaceId: z.string().uuid(),
  title: z.string().min(1).max(500),
  content: z.string().optional(),
  contentJson: z.record(z.string(), z.unknown()).optional(),
  isFolder: z.boolean().optional(),
  parentId: z.string().uuid().optional(),
  visibility: z.enum(["private", "team", "public"]).optional(),
  classification: z.enum(["public", "internal", "confidential", "secret"]).optional(),
  icon: z.string().max(50).optional(),
});

/**
 * POST /api/v1/documents — Create a document.
 */
export async function POST(request: Request) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;

  const scopeErr = requireScope(auth.user, "documents:write");
  if (scopeErr) return scopeErr;

  // Plafond de taille avant tout parsing : Content-Length d'abord, puis mesure
  // du texte réel (l'en-tête peut être absent ou menteur).
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return apiError("Corps trop volumineux (1 Mo maximum)", 413);
  }
  let body: unknown;
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
      return apiError("Corps trop volumineux (1 Mo maximum)", 413);
    }
    body = JSON.parse(raw);
  } catch {
    return apiError("Corps JSON invalide", 400);
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("Données invalides", 400);
  }

  const { spaceId, title, content, contentJson, isFolder, parentId, visibility, classification, icon } =
    parsed.data;

  if (content !== undefined && contentJson !== undefined) {
    return apiError("content et contentJson sont exclusifs", 400);
  }
  if (isFolder && (content !== undefined || contentJson !== undefined)) {
    return apiError("Un dossier n'a pas de contenu", 400);
  }

  let validatedJson: Record<string, unknown> | undefined;
  if (contentJson !== undefined) {
    try {
      validatedJson = validateContentJson(contentJson);
    } catch (e) {
      if (e instanceof ContentJsonError) {
        return NextResponse.json(
          { success: false, error: e.message, path: e.path ?? null },
          { status: 400 },
        );
      }
      throw e;
    }
  }

  // L'espace cible doit appartenir à l'organisation de la clé API
  // (anti-fuite cross-tenant : pas d'injection de document dans l'espace d'un autre tenant).
  const [space] = await db
    .select({ id: spaces.id, classification: spaces.classification })
    .from(spaces)
    .where(and(eq(spaces.id, spaceId), eq(spaces.organizationId, auth.user.orgId)))
    .limit(1);
  if (!space) return apiError("Espace introuvable", 404);

  // Droit d'objet en écriture (audit du 2026-08-19, constat AZ-14). La route
  // s'arrêtait au cloisonnement d'organisation : une clé `documents:write`
  // fabriquée par n'importe quel compte du tenant créait un document dans
  // n'importe quel espace, y compris un espace dont le porteur ignore tout.
  // `checkSpaceWriteAccess` refuse le niveau `viewer`, la lecture ne suffit
  // donc pas à écrire. Même composition qu'en lecture : l'espace est déjà
  // borné à `auth.user.orgId`, le helper ne peut que restreindre davantage.
  const canWrite = await checkSpaceWriteAccess(auth.user, spaceId);
  if (!canWrite) return apiError("Accès refusé", 403);

  // Bases référencées : accessibles et situées dans l'espace cible (après l'accès en écriture).
  if (validatedJson) {
    const blocksErr = await checkDatabaseBlocksAccess(auth.user, validatedJson, spaceId);
    if (blocksErr) return blocksErr;
  }

  // Plafond de classification : un espace `confidential` n'accepte pas un document `public`.
  const floor = (space.classification || "internal") as ClassificationLevel;
  if (classification && !isClassificationAllowed(classification, floor)) {
    return apiError(
      `Classification « ${classification} » non autorisée dans cet espace (niveau minimum : ${floor})`,
      400
    );
  }

  // Le parent doit vivre dans l'espace visé. Sans ce contrôle, `parentId`
  // rattachait un document sous un parent d'un AUTRE espace : arborescence
  // incohérente, et le titre du document greffé apparaît dans un espace où son
  // auteur n'a rien à faire (même classe que le constat AZ-31 côté session).
  // Lisibilité comprise (classification, permission documentaire) : même
  // contrôle que la route REST, 404 uniforme si illisible ou hors espace.
  if (parentId) {
    const parentCheck = await validateParentInSpace(auth.user, parentId, spaceId);
    if (!parentCheck.ok) return apiError(parentCheck.error, parentCheck.status);
  }

  // Collision de chemin : (space_id, file_path) est unique. Sans ce contrôle,
  // deux titres de même slug donnaient un 500 (et, pour un document, le fichier
  // git existant était écrasé puis supprimé au rollback).
  const slug = slugify(title, { lower: true, strict: true });
  const filePath = isFolder ? `${slug}/` : `${slug}.md`;
  const [clash] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.spaceId, spaceId), eq(documents.filePath, filePath)))
    .limit(1);
  if (clash) return apiError("Un élément de même nom existe déjà dans cet espace", 409);

  try {
    if (isFolder) {
      const folder = await createFolder({
        spaceId,
        title,
        parentId: parentId ?? null,
        visibility,
        classification,
        icon: icon ?? null,
        createdBy: auth.user.id,
        authorName: auth.user.name,
        authorEmail: auth.user.email,
        activitySource: "api",
      });
      return apiSuccess(folder, undefined, 201);
    }
    const created = await createDocument({
      spaceId,
      title,
      content,
      contentJson: validatedJson,
      parentId: parentId ?? null,
      visibility,
      classification,
      icon: icon ?? null,
      createdBy: auth.user.id,
      authorName: auth.user.name,
      authorEmail: auth.user.email,
      activitySource: "api",
    });
    return apiSuccess(created, undefined, 201);
  } catch (e) {
    if (e instanceof SpaceNotFoundError) return apiError("Espace introuvable", 404);
    if (e instanceof ParentNotFoundError) return apiError("Dossier parent introuvable", 404);
    const pgErr = e as { code?: string; cause?: { code?: string } } | null;
    if (pgErr?.code === "23505" || pgErr?.cause?.code === "23505") {
      return apiError("Un élément de même nom existe déjà dans cet espace", 409);
    }
    logger.error({ error: String(e), spaceId }, "API v1 document creation failed");
    return apiError("Impossible de créer l'élément", 500);
  }
}
