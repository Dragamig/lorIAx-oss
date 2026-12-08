import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { findUnmanagedOrgIds, findUserRole, notifyMfaReset, resetUserMfa } from "@/lib/auth/mfa/admin";
import { verifyReauth } from "@/lib/auth/mfa/reauth";
import { revokeUserSessions } from "@/lib/auth/revoke-sessions";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import { getOrgMemberIds } from "@/lib/org/org-members";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
import type { UserRole } from "@/types";

const resetBodySchema = z.object({ password: z.string().max(1024).optional() }).strict();

/**
 * Réinitialise la MFA d'un membre de l'organisation : facteurs et codes de
 * secours supprimés, sessions révoquées. Un admin ou un super_admin n'est
 * réinitialisable que par un super_admin ; une cible présente dans une organisation
 * que l'acteur n'administre pas est refusée (403). L'acteur doit confirmer son
 * mot de passe dans le corps (`password`) : sinon 403 `reauth_failed` (mot de passe
 * absent ou faux) ou `reauth_required` (compte sans mot de passe local, connexion
 * trop ancienne). La cible est prévenue par e-mail.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole as UserRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  // Corps absent : traité comme un mot de passe manquant (403 reauth_required).
  let body: z.infer<typeof resetBodySchema> = {};
  if ((await req.clone().text()).trim() !== "") {
    const parsedBody = await parseJson(req, resetBodySchema);
    if (!parsedBody.ok) return parsedBody.response;
    body = parsedBody.data;
  }
  const authTime = (user as { authTime?: number }).authTime;
  if (!(await verifyReauth(user.id, body?.password, authTime))) {
    const noPassword = typeof body?.password !== "string" || body.password.length === 0;
    return NextResponse.json(
      noPassword
        ? { error: "Confirmez votre mot de passe pour réinitialiser la MFA", code: "reauth_required" }
        : { error: "Mot de passe incorrect", code: "reauth_failed" },
      { status: 403 },
    );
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
    await notifyMfaReset(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return safeErrorResponse(err, { context: "admin/users/mfa/reset" });
  }
}
