import { db } from "@/lib/db";
import { userDatabaseColumns, userDatabaseViews } from "@/lib/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { authenticateApiRequest, requireScope } from "@/lib/api/auth-api";
import { apiSuccess, apiError } from "@/lib/api/response";
import { readJsonBody } from "@/lib/api/read-json-body";
import { requireApiDatabaseAccess } from "@/lib/databases/api-access";
import { getApiView, presentView, resolveGroupByColumn } from "@/lib/databases/api-views";
import { decideViewDelete, decideViewUpdate, lockDatabaseViews } from "@/lib/databases/view-access";
import { viewConfigSchema } from "@/lib/bases/view-config";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string; viewId: string }> };

const idSchema = z.string().uuid();

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    // null retire le regroupement (le client retombe sur la 1re colonne select).
    groupByColumnId: z.string().min(1).nullable().optional(),
    config: viewConfigSchema
      .refine(
        (c) => c.groupByColumnId === undefined || c.groupByColumnId === null || typeof c.groupByColumnId === "string",
        "config.groupByColumnId : chaîne ou null attendu",
      )
      .optional(),
    isDefault: z.boolean().optional(),
    position: z.number().int().min(0).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Aucun champ à modifier");

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "23505" || err?.cause?.code === "23505";
};

const NOT_FOUND = () => apiError("Vue introuvable", 404);

/** GET /api/v1/databases/{id}/views/{viewId} */
export async function GET(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:read");
  if (scopeErr) return scopeErr;

  const { id, viewId } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  if (!idSchema.safeParse(viewId).success) return NOT_FOUND();
  const res = await requireApiDatabaseAccess(auth.user, id, "viewer");
  if ("error" in res) return res.error;

  const view = await getApiView(db, id, viewId);
  if (!view) return NOT_FOUND();
  return apiSuccess(presentView(view));
}

/** PATCH /api/v1/databases/{id}/views/{viewId} : nom, regroupement kanban, config, défaut, position. */
export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const { id, viewId } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  if (!idSchema.safeParse(viewId).success) return NOT_FOUND();

  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = updateSchema.safeParse(read.body);
  if (!parsed.success) return apiError("Données invalides", 400);
  const input = parsed.data;

  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  const snapshot = await getApiView(db, id, viewId);
  if (!snapshot) return NOT_FOUND();

  const cfgGroup = input.config?.groupByColumnId as string | null | undefined;
  const groupKey = input.groupByColumnId !== undefined ? input.groupByColumnId : cfgGroup;
  if (groupKey !== undefined && groupKey !== null && snapshot.type !== "kanban") {
    return apiError("groupByColumnId : réservé aux vues kanban", 400);
  }

  try {
    const outcome = await db.transaction(async (tx) => {
      const decision = await decideViewUpdate(tx, {
        view: snapshot,
        userId: auth.user.id,
        patch: { isDefault: input.isDefault },
      });
      if (!decision.ok) return { error: decision.error, status: decision.status as number };
      const existing = decision.view;

      const config: Record<string, unknown> = {
        ...((existing.config as Record<string, unknown> | null) ?? {}),
        ...(input.config ?? {}),
      };
      if (groupKey === null) {
        delete config.groupByColumnId;
      } else if (groupKey !== undefined) {
        const columns = await tx
          .select({ id: userDatabaseColumns.id, name: userDatabaseColumns.name, type: userDatabaseColumns.type })
          .from(userDatabaseColumns)
          .where(eq(userDatabaseColumns.databaseId, id))
          .orderBy(asc(userDatabaseColumns.position));
        const g = resolveGroupByColumn(groupKey, columns);
        if (!g.ok) return { error: g.error, status: 400 };
        config.groupByColumnId = g.id;
      }

      if (decision.unsetDefaultOthers) {
        await tx
          .update(userDatabaseViews)
          .set({ isDefault: false })
          .where(and(eq(userDatabaseViews.databaseId, id), eq(userDatabaseViews.scope, "shared")));
      }

      const set: Partial<typeof userDatabaseViews.$inferInsert> = { config, updatedAt: new Date() };
      if (input.name !== undefined) set.name = input.name;
      if (input.isDefault !== undefined) set.isDefault = input.isDefault;
      if (input.position !== undefined) set.position = input.position;
      const [updated] = await tx
        .update(userDatabaseViews)
        .set(set)
        .where(and(eq(userDatabaseViews.id, viewId), eq(userDatabaseViews.databaseId, id)))
        .returning();
      return { view: updated };
    });
    if ("error" in outcome) return apiError(outcome.error ?? "Erreur", outcome.status ?? 400);
    return apiSuccess(presentView(outcome.view));
  } catch (e) {
    if (isUniqueViolation(e)) return apiError("Nom de vue déjà utilisé", 409);
    throw e;
  }
}

/** DELETE /api/v1/databases/{id}/views/{viewId} : refusé (409) pour la dernière vue partagée. */
export async function DELETE(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const { id, viewId } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  if (!idSchema.safeParse(viewId).success) return NOT_FOUND();
  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  const snapshot = await getApiView(db, id, viewId);
  if (!snapshot) return NOT_FOUND();

  const outcome = await db.transaction(async (tx) => {
    await lockDatabaseViews(tx, id);
    const decision = await decideViewDelete(tx, { view: snapshot, userId: auth.user.id });
    if (!decision.ok) return decision;
    await tx.delete(userDatabaseViews).where(and(eq(userDatabaseViews.id, viewId), eq(userDatabaseViews.databaseId, id)));
    if (decision.promoteDefault) {
      const [next] = await tx
        .select({ id: userDatabaseViews.id })
        .from(userDatabaseViews)
        .where(and(eq(userDatabaseViews.databaseId, id), eq(userDatabaseViews.scope, "shared")))
        .orderBy(userDatabaseViews.position)
        .limit(1);
      if (next) await tx.update(userDatabaseViews).set({ isDefault: true }).where(eq(userDatabaseViews.id, next.id));
    }
    return decision;
  });
  if (!outcome.ok) {
    // La dernière vue partagée ne se supprime pas : conflit d'état (409), pas une donnée invalide.
    return apiError(outcome.error, outcome.status === 400 ? 409 : outcome.status);
  }
  return apiSuccess({ id: viewId, deleted: true });
}
