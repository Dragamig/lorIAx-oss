import type { SessionUser } from "@/types";
import { hasOrgMembershipRow } from "@/lib/org/resolve-request-org";

/**
 * Does the global role give this user the administration of `orgId`?
 * `super_admin`: always. `admin`: only with a real organization_members row,
 * without the opening shortcut of the shared default tenant (ADR-079, AZ-06).
 * Other roles: never. Callers use it to lift space or classification filters
 * inside ONE organisation; it never widens a query beyond `orgId`.
 */
export async function isOrgAdministrator(
  user: Pick<SessionUser, "id" | "globalRole">,
  orgId: string | null | undefined,
): Promise<boolean> {
  if (user.globalRole === "super_admin") return true;
  if (user.globalRole !== "admin" || !orgId) return false;
  return hasOrgMembershipRow(user.id, orgId);
}
