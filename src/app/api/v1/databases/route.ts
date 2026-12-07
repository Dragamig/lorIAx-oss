import { db } from "@/lib/db";
import { spaces, userDatabases, userDatabaseColumns, userDatabaseViews } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authenticateApiRequest, requireScope } from "@/lib/api/auth-api";
import { apiSuccess, apiError } from "@/lib/api/response";
import { readJsonBody } from "@/lib/api/read-json-body";
import { checkSpaceReadAccess, checkSpaceWriteAccess, getAccessibleSpaceIds, getSpacePermission } from "@/lib/auth/check-access";
import { listAccessibleDatabases } from "@/lib/databases/list-databases";
import { WRITABLE_TYPES } from "@/lib/databases/api-cells";
import { findDuplicateName, reservedNameError, sanitizeColumnConfig } from "@/lib/databases/api-column-config";
import { z } from "zod";

const columnSchema = z.object({
  name: z.string().trim().min(1).max(255),
  type: z.string().refine((t) => WRITABLE_TYPES.includes(t), "Type de colonne non pris en charge"),
  config: z.record(z.string(), z.unknown()).optional(),
});

const createSchema = z.object({
  spaceId: z.string().uuid(),
  name: z.string().trim().min(1).max(255),
  description: z.string().max(5000).optional(),
  icon: z.string().max(64).optional(),
  columns: z.array(columnSchema).max(100).optional(),
});

/** Colonnes par défaut, identiques à la création interne. */
const DEFAULT_COLUMNS = [
  { name: "ID", type: "number", config: {} },
  { name: "Nom", type: "text", config: {} },
  { name: "Statut", type: "select", config: { options: ["À faire", "En cours", "Terminé"] } },
];

/**
 * GET /api/v1/databases : bases actives, filtrables par `spaceId`.
 */
export async function GET(request: Request) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:read");
  if (scopeErr) return scopeErr;

  const spaceId = new URL(request.url).searchParams.get("spaceId");
  let spaceIds: string[];
  if (spaceId) {
    if (!z.string().uuid().safeParse(spaceId).success) return apiError("Données invalides", 400);
    // checkSpaceReadAccess borne à l'organisation de la clé : autre org = 404.
    const ok = await checkSpaceReadAccess(auth.user, spaceId, { orgId: auth.user.orgId });
    if (!ok) return apiError("Espace introuvable", 404);
    spaceIds = [spaceId];
  } else {
    // getAccessibleSpaceIds laisse passer un admin global sans ligne d'appartenance à
    // l'organisation (pas de hasOrgMembershipRow, AZ-06) : on recoupe avec
    // getSpacePermission, qui applique ce contrôle (espaces secrets compris).
    const candidates = await getAccessibleSpaceIds(auth.user);
    const checked = await Promise.all(
      candidates.map(async (sid) => ((await getSpacePermission(auth.user.id, sid)) ? sid : null)),
    );
    spaceIds = checked.filter((sid): sid is string => sid !== null);
  }

  const items = await listAccessibleDatabases({ orgId: auth.user.orgId, spaceIds });
  return apiSuccess(items, { total: items.length });
}

/**
 * POST /api/v1/databases : crée une base (colonnes optionnelles) et sa vue par défaut.
 */
export async function POST(request: Request) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = createSchema.safeParse(read.body);
  if (!parsed.success) return apiError("Données invalides", 400);
  const { spaceId, name, description, icon, columns } = parsed.data;

  // L'espace doit appartenir à l'organisation de la clé (anti-fuite cross-tenant).
  const [space] = await db
    .select({ id: spaces.id })
    .from(spaces)
    .where(and(eq(spaces.id, spaceId), eq(spaces.organizationId, auth.user.orgId)))
    .limit(1);
  if (!space) return apiError("Espace introuvable", 404);

  const canWrite = await checkSpaceWriteAccess(auth.user, spaceId, { orgId: auth.user.orgId });
  if (!canWrite) return apiError("Accès refusé", 403);

  let colDefs: { name: string; type: string; config: Record<string, unknown> }[] = DEFAULT_COLUMNS;
  if (columns && columns.length > 0) {
    const dup = findDuplicateName(columns.map((c) => c.name));
    if (dup) return apiError(`Nom de colonne en double : ${dup}`, 400);
    colDefs = [];
    for (const c of columns) {
      const reserved = reservedNameError(c.name);
      if (reserved) return apiError(reserved, 400);
      const cfg = sanitizeColumnConfig(c.type, c.config);
      if (!cfg.ok) return apiError(`Colonne « ${c.name} » : ${cfg.error}`, 400);
      colDefs.push({ name: c.name, type: c.type, config: cfg.config });
    }
  }

  // Atomique : base + colonnes + vue par défaut (sans vue, /bases/[id] est inutilisable).
  const created = await db.transaction(async (tx) => {
    const [database] = await tx
      .insert(userDatabases)
      .values({ name, description, icon, spaceId, createdBy: auth.user.id })
      .returning();
    const cols = await tx
      .insert(userDatabaseColumns)
      .values(
        colDefs.map((c, i) => ({
          databaseId: database.id,
          name: c.name,
          type: c.type as "text",
          config: c.config,
          position: i,
        })),
      )
      .returning();
    await tx.insert(userDatabaseViews).values({
      databaseId: database.id,
      name: "Tableau",
      type: "grid",
      isDefault: true,
      position: 0,
      scope: "shared",
      createdBy: auth.user.id,
    });
    return { database, cols };
  });

  const { database, cols } = created;
  return apiSuccess(
    {
      id: database.id,
      spaceId: database.spaceId,
      name: database.name,
      description: database.description,
      icon: database.icon,
      createdAt: database.createdAt,
      updatedAt: database.updatedAt,
      columns: cols.map((c) => ({ id: c.id, name: c.name, type: c.type, config: c.config, position: c.position })),
    },
    undefined,
    201,
  );
}
