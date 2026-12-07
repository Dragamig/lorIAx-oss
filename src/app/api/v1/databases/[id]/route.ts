import { db } from "@/lib/db";
import { userDatabases, userDatabaseColumns } from "@/lib/db/schema";
import { asc, eq, sql } from "drizzle-orm";
import { authenticateApiRequest, requireScope } from "@/lib/api/auth-api";
import { apiSuccess, apiError } from "@/lib/api/response";
import { readJsonBody } from "@/lib/api/read-json-body";
import { requireApiDatabaseAccess } from "@/lib/databases/api-access";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

const idSchema = z.string().uuid();

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(5000).nullable().optional(),
    icon: z.string().max(64).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Aucun champ à modifier");

function present(d: {
  id: string;
  spaceId: string;
  name: string;
  description: string | null;
  icon: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: d.id,
    spaceId: d.spaceId,
    name: d.name,
    description: d.description,
    icon: d.icon,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

/** GET /api/v1/databases/{id} : base, colonnes et nombre de lignes. */
export async function GET(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:read");
  if (scopeErr) return scopeErr;

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  const res = await requireApiDatabaseAccess(auth.user, id, "viewer");
  if ("error" in res) return res.error;

  const [columns, [count]] = await Promise.all([
    db
      .select({
        id: userDatabaseColumns.id,
        name: userDatabaseColumns.name,
        type: userDatabaseColumns.type,
        config: userDatabaseColumns.config,
        position: userDatabaseColumns.position,
      })
      .from(userDatabaseColumns)
      .where(eq(userDatabaseColumns.databaseId, id))
      .orderBy(asc(userDatabaseColumns.position), asc(userDatabaseColumns.createdAt)),
    db
      .select({ n: sql<number>`(select count(*)::int from user_database_rows r where r.database_id = ${id})` })
      .from(userDatabases)
      .where(eq(userDatabases.id, id))
      .limit(1),
  ]);

  return apiSuccess({ ...present(res.database), rowCount: Number(count?.n ?? 0), columns });
}

/** PATCH /api/v1/databases/{id} : renomme ou décrit la base. */
export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);

  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = updateSchema.safeParse(read.body);
  if (!parsed.success) return apiError("Données invalides", 400);

  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  const [updated] = await db
    .update(userDatabases)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(userDatabases.id, id))
    .returning();
  if (!updated) return apiError("Base de données introuvable", 404);
  return apiSuccess(present(updated));
}

/** DELETE /api/v1/databases/{id} : archive la base (pas de suppression définitive). */
export async function DELETE(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  const now = new Date();
  await db.update(userDatabases).set({ archivedAt: now, updatedAt: now }).where(eq(userDatabases.id, id));
  return apiSuccess({ id, archived: true });
}
