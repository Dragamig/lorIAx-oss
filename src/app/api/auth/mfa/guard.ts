import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { auditSecurity } from "@/lib/audit/security-events";
import { verifyReauth } from "@/lib/auth/mfa/reauth";
import { revokeOtherUserAuthSessions } from "@/lib/auth/session-store";

export type MfaSessionUser = {
  id: string;
  email: string;
  globalRole?: string;
  /** Identifiant de la session courante, conservé quand on coupe les autres. */
  sid?: string;
  /** Instant de la connexion (ms), exigé récent pour un compte sans mot de passe local. */
  authTime?: number;
};

/**
 * Session requise. Les routes MFA restent accessibles à un admin dont
 * l'enrôlement est obligatoire : c'est précisément par elles qu'il s'enrôle.
 */
export async function requireMfaUser(): Promise<MfaSessionUser | NextResponse> {
  const session = await auth();
  const user = session?.user as { id?: string; sid?: string; authTime?: number; email?: string; globalRole?: string } | undefined;
  if (!user?.id) {
    auditSecurity("access_denied", {
      result: "denied",
      details: { guard: "requireMfaUser", status: 401 },
    });
  }
  if (!user?.id) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  return { id: user.id, email: user.email ?? "", globalRole: user.globalRole, sid: user.sid, authTime: user.authTime };
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null);
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

/** Renvoie une réponse d'erreur si le mot de passe de confirmation est refusé. */
export async function requireReauth(
  userId: string,
  body: Record<string, unknown>,
  authTime?: number,
): Promise<NextResponse | null> {
  if (await verifyReauth(userId, body.password, authTime)) return null;
  auditSecurity("access_denied", {
    userId,
    result: "denied",
    details: { guard: "requireReauth", status: 403, reason: "reauth_failed" },
  });
  // Sans mot de passe fourni (compte LDAP à connexion trop ancienne) : le client
  // doit se reconnecter, pas ressaisir un mot de passe.
  const noPassword = typeof body.password !== "string" || body.password.length === 0;
  return NextResponse.json(
    noPassword
      ? { error: "Reconnectez-vous pour confirmer cette action", code: "reauth_required" }
      : { error: "Mot de passe incorrect", code: "reauth_failed" },
    { status: 403 },
  );
}

/** Après un changement de facteur : coupe les autres sessions, garde la courante. */
export async function revokeOtherSessions(user: MfaSessionUser): Promise<void> {
  await revokeOtherUserAuthSessions(user.id, user.sid);
  auditSecurity("sessions_revoked", {
    userId: user.id,
    result: "success",
    details: { reason: "mfa_factor_change" },
  });
}
