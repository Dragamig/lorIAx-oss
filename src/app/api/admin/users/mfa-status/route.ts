import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { listMfaStatus } from "@/lib/auth/mfa/admin";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import { getOrgMemberIds } from "@/lib/org/org-members";
import { safeErrorResponse } from "@/lib/api/safe-error";
import type { UserRole } from "@/types";

/** État MFA des membres de l'organisation courante (jamais de secret). */
export async function GET() {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole as UserRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const orgId = await getRequestOrgId(user);
  if (!orgId) return NextResponse.json({ error: "Organisation introuvable" }, { status: 404 });
  try {
    const memberIds = await getOrgMemberIds(orgId);
    if (user.globalRole !== "super_admin" && !memberIds.includes(user.id)) {
      return NextResponse.json({ error: "Organisation introuvable" }, { status: 404 });
    }
    const rows = await listMfaStatus(memberIds);
    const statuses: Record<string, { enabled: boolean; factorCount: number }> = {};
    for (const r of rows) statuses[r.userId] = { enabled: r.factorCount > 0, factorCount: r.factorCount };
    return NextResponse.json({ statuses });
  } catch (err) {
    return safeErrorResponse(err, { context: "admin/users/mfa-status" });
  }
}
