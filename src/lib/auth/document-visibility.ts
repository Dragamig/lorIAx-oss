import { getSpacePermission, getDocumentPermission } from "@/lib/auth/check-access";
import { canViewDocument, canViewByClassification } from "@/lib/auth/rbac";
import type { ClassificationLevel, SessionUser } from "@/types";

export interface VisibilityRow {
  id: string;
  spaceId: string;
  classification: string;
  createdBy: string | null;
}

/**
 * Ne garde que les documents lisibles par l'utilisateur : droit de lecture
 * (espace ou document) ET plafond de classification. Les espaces doivent déjà
 * être cloisonnés par organisation en amont (getAccessibleSpaceIds) ; ici
 * getSpacePermission ne sert qu'à connaître le niveau dans l'espace.
 */
export async function filterViewableDocuments<T extends VisibilityRow>(
  user: SessionUser,
  rows: T[]
): Promise<T[]> {
  const spacePerms = new Map<string, ReturnType<typeof getSpacePermission>>();
  const permFor = (spaceId: string) => {
    let p = spacePerms.get(spaceId);
    if (!p) {
      p = getSpacePermission(user.id, spaceId);
      spacePerms.set(spaceId, p);
    }
    return p;
  };

  const verdicts = await Promise.all(
    rows.map(async (r) => {
      const sp = await permFor(r.spaceId);
      const dp = await getDocumentPermission(user.id, r.id);
      if (!canViewDocument(user.globalRole, sp, dp)) return false;
      return canViewByClassification(r.classification as ClassificationLevel, {
        isAuthenticated: true,
        isSpaceMember: !!sp,
        isSpaceAdmin: sp === "admin",
        isDocumentAuthor: r.createdBy === user.id,
        userGlobalRole: user.globalRole,
      });
    })
  );
  return rows.filter((_, i) => verdicts[i]);
}
