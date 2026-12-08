import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { spaces, userDatabases } from "@/lib/db/schema";
import { getSpacePermission } from "@/lib/auth/check-access";
import { apiError } from "@/lib/api/response";
import type { ApiUser } from "@/lib/api/auth-api";
import type { PermissionLevel } from "@/types";

export type ApiDatabaseMinPermission = "viewer" | "editor";

export interface ApiDatabase {
  id: string;
  spaceId: string;
  name: string;
  description: string | null;
  icon: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

const LEVEL: Record<PermissionLevel, number> = { viewer: 1, editor: 2, admin: 3 };

export interface DatabaseAccessInput {
  /** Base chargée, ou null si absente. */
  database: { archivedAt: Date | null; deletedAt: Date | null } | null;
  /** Organisation propriétaire de l'espace de la base (null si espace absent). */
  spaceOrgId: string | null;
  /** Organisation de la clé API. */
  apiOrgId: string;
  /** Permission de l'utilisateur sur l'espace. */
  permission: PermissionLevel | null;
  min: ApiDatabaseMinPermission;
}

/**
 * Décision pure d'accès. 404 pour tout ce qui ne doit pas révéler l'existence
 * (absente, archivée, supprimée, autre organisation), 403 si permission
 * insuffisante, null si l'accès est accordé.
 */
export function decideDatabaseAccess(input: DatabaseAccessInput): { status: 403 | 404; error: string } | null {
  const { database, spaceOrgId, apiOrgId, permission, min } = input;
  if (!database || database.archivedAt || database.deletedAt || spaceOrgId !== apiOrgId) {
    return { status: 404, error: "Base de données introuvable" };
  }
  if (!permission || LEVEL[permission] < LEVEL[min]) {
    return { status: 403, error: "Permission insuffisante sur cette base de données" };
  }
  return null;
}

/**
 * Point d'entrée unique de contrôle d'accès aux bases pour l'API v1 et
 * databaseBlock. Usage : `const res = await requireApiDatabaseAccess(...);
 * if ("error" in res) return res.error;`
 */
export async function requireApiDatabaseAccess(
  apiUser: Pick<ApiUser, "id" | "orgId">,
  databaseId: string,
  minPermission: ApiDatabaseMinPermission,
): Promise<{ database: ApiDatabase } | { error: ReturnType<typeof apiError> }> {
  const [row] = await db
    .select({
      id: userDatabases.id,
      spaceId: userDatabases.spaceId,
      name: userDatabases.name,
      description: userDatabases.description,
      icon: userDatabases.icon,
      createdBy: userDatabases.createdBy,
      createdAt: userDatabases.createdAt,
      updatedAt: userDatabases.updatedAt,
      archivedAt: userDatabases.archivedAt,
      deletedAt: userDatabases.deletedAt,
      spaceOrgId: spaces.organizationId,
    })
    .from(userDatabases)
    .innerJoin(spaces, eq(spaces.id, userDatabases.spaceId))
    .where(eq(userDatabases.id, databaseId))
    .limit(1);

  // Organisation vérifiée AVANT la permission : getSpacePermission seul ne filtre pas l'org.
  const sameOrg = !!row && row.spaceOrgId === apiUser.orgId;
  const permission = row && sameOrg ? await getSpacePermission(apiUser.id, row.spaceId) : null;

  const denied = decideDatabaseAccess({
    database: row ?? null,
    spaceOrgId: row?.spaceOrgId ?? null,
    apiOrgId: apiUser.orgId,
    permission,
    min: minPermission,
  });
  if (denied) return { error: apiError(denied.error, denied.status) };

  const { archivedAt: _a, deletedAt: _d, spaceOrgId: _o, ...database } = row!;
  return { database };
}
