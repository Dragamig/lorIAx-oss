import { db } from "@/lib/db";
import { userDatabaseColumns } from "@/lib/db/schema";
import { asc, eq, sql } from "drizzle-orm";
import { authenticateApiRequest, requireScope } from "@/lib/api/auth-api";
import { apiSuccess, apiError } from "@/lib/api/response";
import { readJsonBody } from "@/lib/api/read-json-body";
import { requireApiDatabaseAccess } from "@/lib/databases/api-access";
import {
  findDuplicateName,
  isWritableType,
  reservedNameError,
  sanitizeColumnConfig,
} from "@/lib/databases/api-column-config";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

const idSchema = z.string().uuid();

const createSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.string(),
  config: z.unknown().optional(),
});

function present(c: { id: string; name: string; type: string; config: unknown; position: number }) {
  return { id: c.id, name: c.name, type: c.type, config: c.config, position: c.position };
}

/** GET /api/v1/databases/{id}/columns : colonnes de la base, dans l'ordre. */
export async function GET(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:read");
  if (scopeErr) return scopeErr;

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  const res = await requireApiDatabaseAccess(auth.user, id, "viewer");
  if ("error" in res) return res.error;

  const columns = await db
    .select({
      id: userDatabaseColumns.id,
      name: userDatabaseColumns.name,
      type: userDatabaseColumns.type,
      config: userDatabaseColumns.config,
      position: userDatabaseColumns.position,
    })
    .from(userDatabaseColumns)
    .where(eq(userDatabaseColumns.databaseId, id))
    .orderBy(asc(userDatabaseColumns.position), asc(userDatabaseColumns.createdAt));
  return apiSuccess(columns, { total: columns.length });
}

/** POST /api/v1/databases/{id}/columns : ajoute une colonne (types écrivables seulement). */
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
  const { name, type } = parsed.data;
  if (!isWritableType(type)) return apiError(`Type de colonne non pris en charge via l'API : ${type}`, 400);
  const reserved = reservedNameError(name);
  if (reserved) return apiError(reserved, 400);
  const cfg = sanitizeColumnConfig(type, parsed.data.config);
  if (!cfg.ok) return apiError(cfg.error, 400);

  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  // Verrou advisory (comme la route interne) : unicité du nom et position sans course.
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
    const existing = await tx
      .select({ name: userDatabaseColumns.name, position: userDatabaseColumns.position })
      .from(userDatabaseColumns)
      .where(eq(userDatabaseColumns.databaseId, id));
    if (findDuplicateName([...existing.map((c) => c.name), name]) !== null) return null;
    const position = existing.reduce((m, c) => Math.max(m, c.position), -1) + 1;
    const [inserted] = await tx
      .insert(userDatabaseColumns)
      .values({ databaseId: id, name, type: type as "text", config: cfg.config, position })
      .returning();
    return inserted;
  });
  if (!result) return apiError(`Une colonne nommée « ${name} » existe déjà`, 400);
  return apiSuccess(present(result), undefined, 201);
}
