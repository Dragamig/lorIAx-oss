import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { findUnmanagedOrgIds, findUserRole, resetUserMfa } from "@/lib/auth/mfa/admin";
import { revokeUserSessions } from "@/lib/auth/revoke-sessions";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import { getOrgMemberIds } from "@/lib/org/org-members";
import { safeErrorResponse } from "@/lib/api/safe-error";
import type { UserRole } from "@/types";

/**
 * Réinitialise la MFA d'un membre de l'organisation : facteurs et codes de
 * secours supprimés, sessions révoquées. Un admin ou un super_admin n'est
 * réinitialisable que par un super_admin ; une cible présente dans une organisation
 * que l'acteur n'administre pas est refusée (403).
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole as UserRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const orgId = await getRequestOrgId(user);
  if (!orgId) return NextResponse.json({ error: "Organisation introuvable" }, { status: 404 });

  const { id } = await ctx.params;
  const memberIds = await getOrgMemberIds(orgId);
  // L'acteur doit lui-même avoir une ligne d'appartenance (le tenant par défaut
  // n'en donne pas par simple résolution d'hôte). Seul le super_admin traverse.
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
      // Réservé au super_admin : réinitialiser un compte d'administration.
      if (targetRole === "super_admin" || targetRole === "admin") {
        return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
      }
      // La MFA est globale : refuser si la cible relève d'une organisation non administrée par l'acteur.
      if ((await findUnmanagedOrgIds(user.id, id)).length > 0) {
        return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
      }
    }
    await resetUserMfa(id, user.id);
    await revokeUserSessions(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return safeErrorResponse(err, { context: "admin/users/mfa/reset" });
  }
}
