import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organizations } from "@/lib/db/schema-org";
import { getDefaultOrgId } from "./get-org-id";
import { hasOrgMembershipRow } from "./resolve-request-org";

/**
 * Slug réel de l'organisation pour la section « Quitter l'organisation »,
 * ou `null` quand la section ne doit pas s'afficher : pas de session, pas de
 * ligne de membre, organisation introuvable, ou organisation par défaut
 * (tenant ouvert à tous : le départ n'aurait aucun effet visible, les routes
 * `members/me` y répondent 404).
 */
export async function getLeaveSectionSlug(userId: string | null, orgId: string | null): Promise<string | null> {
  if (!userId || !orgId) return null;
  try {
    if (orgId === (await getDefaultOrgId())) return null;
    if (!(await hasOrgMembershipRow(userId, orgId))) return null;
    const [org] = await db.select({ slug: organizations.slug }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return org?.slug ?? null;
  } catch {
    return null;
  }
}
