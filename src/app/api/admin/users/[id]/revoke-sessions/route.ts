import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { findUnmanagedOrgIds, findUserRole } from "@/lib/auth/mfa/admin";
import { revokeUserSessions } from "@/lib/auth/revoke-sessions";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import { getOrgMemberIds } from "@/lib/org/org-members";
import { auditSecurity } from "@/lib/audit/security-events";
import { safeErrorResponse } from "@/lib/api/safe-error";
import type { UserRole } from "@/types";

/**
 * Révoque toutes les sessions d'un membre de l'organisation (ASVS V7.4.5).
 * Mêmes gardes que la réinitialisation MFA : appartenance à l'organisation,
 * un admin ou un super_admin n'est visé que par un super_admin, et une cible
 * relevant d'une organisation non administrée par l'acteur est refusée.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole as UserRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const orgId = await getRequestOrgId(user);
  if (!orgId) return NextResponse.json({ error: "Organisation introuvable" }, { status: 404 });

  const { id } = await ctx.params;
  const memberIds = await getOrgMemberIds(orgId);
  if (user.globalRole !== "super_admin" && !memberIds.includes(user.id)) {
    return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 });
  }
  if (!memberIds.includes(id)) {
    return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 });
  }

  try {
    const targetRole = await findUserRole(id);
    if (!targetRole) return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 });
    if (user.globalRole !== "super_admin") {
      if (targetRole === "super_admin" || targetRole === "admin") {
        return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
      }
      if ((await findUnmanagedOrgIds(user.id, id)).length > 0) {
        return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
      }
    }
    await revokeUserSessions(id);
    auditSecurity("sessions_revoked", {
      userId: user.id,
      result: "success",
      request,
      details: { targetUserId: id, by: "admin" },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return safeErrorResponse(err, { context: "admin/users/revoke-sessions" });
  }
}
