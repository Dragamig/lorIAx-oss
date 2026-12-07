import { db } from "@/lib/db";
import { userDatabaseColumns, userDatabaseViews } from "@/lib/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { authenticateApiRequest, requireScope } from "@/lib/api/auth-api";
import { apiSuccess, apiError } from "@/lib/api/response";
import { readJsonBody } from "@/lib/api/read-json-body";
import { requireApiDatabaseAccess } from "@/lib/databases/api-access";
import {
  API_VIEW_TYPES,
  apiViewsCondition,
  presentView,
  resolveGroupByColumn,
  toStoredViewType,
} from "@/lib/databases/api-views";
import { lockDatabaseViews } from "@/lib/databases/view-access";
import { viewConfigSchema } from "@/lib/bases/view-config";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

const idSchema = z.string().uuid();

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    type: z.enum(API_VIEW_TYPES),
    groupByColumnId: z.string().min(1).optional(),
    config: viewConfigSchema.optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "23505" || err?.cause?.code === "23505";
};

/** GET /api/v1/databases/{id}/views : vues partagées de type table ou kanban. */
export async function GET(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:read");
  if (scopeErr) return scopeErr;

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  const res = await requireApiDatabaseAccess(auth.user, id, "viewer");
  if ("error" in res) return res.error;

  const views = await db
    .select()
    .from(userDatabaseViews)
    .where(apiViewsCondition(id))
    .orderBy(asc(userDatabaseViews.position), asc(userDatabaseViews.createdAt));
  return apiSuccess(views.map(presentView), { total: views.length });
}

/** POST /api/v1/databases/{id}/views : crée une vue partagée (table ou kanban). */
export async function POST(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);

  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = createSchema.safeParse(read.body);
  if (!parsed.success) return apiError("Données invalides", 400);
  const input = parsed.data;
  const groupKey = input.groupByColumnId ?? (typeof input.config?.groupByColumnId === "string" ? input.config.groupByColumnId : undefined);
  if (groupKey !== undefined && input.type !== "kanban") {
    return apiError("groupByColumnId : réservé aux vues kanban", 400);
  }

  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  try {
    const outcome = await db.transaction(async (tx) => {
      await lockDatabaseViews(tx, id);
      const config: Record<string, unknown> = {
        filters: [],
        sorts: [],
        visibleColumns: "*",
        version: "v1",
        ...(input.config ?? {}),
      };
      if (groupKey !== undefined) {
        const columns = await tx
          .select({ id: userDatabaseColumns.id, name: userDatabaseColumns.name, type: userDatabaseColumns.type })
          .from(userDatabaseColumns)
          .where(eq(userDatabaseColumns.databaseId, id));
        const g = resolveGroupByColumn(groupKey, columns);
        if (!g.ok) return { error: g.error };
        config.groupByColumnId = g.id;
      }

      const [maxPos] = await tx
        .select({ max: sql<number>`COALESCE(MAX(${userDatabaseViews.position}), -1)` })
        .from(userDatabaseViews)
        .where(and(eq(userDatabaseViews.databaseId, id), eq(userDatabaseViews.scope, "shared")));

      if (input.isDefault) {
        await tx
          .update(userDatabaseViews)
          .set({ isDefault: false })
          .where(and(eq(userDatabaseViews.databaseId, id), eq(userDatabaseViews.scope, "shared")));
      }

      const [created] = await tx
        .insert(userDatabaseViews)
        .values({
          databaseId: id,
          name: input.name,
          type: toStoredViewType(input.type),
          config,
          isDefault: input.isDefault ?? false,
          scope: "shared",
          position: (maxPos?.max ?? -1) + 1,
          createdBy: auth.user.id,
        })
        .returning();
      return { view: created };
    });
    if ("error" in outcome) return apiError(outcome.error as string, 400);
    return apiSuccess(presentView(outcome.view), undefined, 201);
  } catch (e) {
    if (isUniqueViolation(e)) return apiError("Nom de vue déjà utilisé", 409);
    throw e;
  }
}
