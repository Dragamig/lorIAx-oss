import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { findUnmanagedOrgIds, findUserRole } from "@/lib/auth/mfa/admin";
import { issueAdminEnrollmentCode } from "@/lib/auth/mfa/enroll-proof";
import { verifyReauth } from "@/lib/auth/mfa/reauth";
import { auditSecurity } from "@/lib/audit/security-events";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import { getOrgMemberIds } from "@/lib/org/org-members";
import { safeErrorResponse } from "@/lib/api/safe-error";
import type { UserRole } from "@/types";

const bodySchema = z.object({ password: z.string().optional() });

/**
 * Voie de secours du premier enrôlement MFA (instance sans e-mail) : génère pour un
 * membre un code à usage unique, valable 24 h, à lui transmettre hors bande. Le code
 * n'est renvoyé qu'ici, une seule fois. Mêmes gardes que la réinitialisation de MFA :
 * un compte d'administration n'est servi que par un super_admin ; une cible présente
 * dans une organisation que l'acteur n'administre pas est refusée ; mot de passe de
 * l'acteur requis (`reauth_required` / `reauth_failed`).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole as UserRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  const password = parsed.success ? parsed.data.password : undefined;
  const authTime = (user as { authTime?: number }).authTime;
  if (!(await verifyReauth(user.id, password, authTime))) {
    const noPassword = typeof password !== "string" || password.length === 0;
    return NextResponse.json(
      noPassword
        ? { error: "Confirmez votre mot de passe pour générer un code", code: "reauth_required" }
        : { error: "Mot de passe incorrect", code: "reauth_failed" },
      { status: 403 },
    );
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
    const { code, expiresAt } = await issueAdminEnrollmentCode(id);
    auditSecurity("mfa_enroll_code_issued", {
      userId: id,
      result: "success",
      request: req,
      details: { actorId: user.id },
    });
    return NextResponse.json({ code, expiresAt: expiresAt.toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return safeErrorResponse(err, { context: "admin/users/mfa/enroll-code" });
  }
}
