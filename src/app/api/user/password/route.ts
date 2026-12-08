import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/lib/auth/password-hash";
import { validateNewPassword } from "@/lib/auth/password-policy";
import { revokeAllUserAuthSessions } from "@/lib/auth/session-store";
import { revokeUserApiKeys } from "@/lib/auth/revoke-sessions";
import { auditSecurity } from "@/lib/audit/security-events";
import {
  AUTH_FAILURE_TIERS,
  AUTH_IP_TIERS,
  consumeQuota,
  getClientIpOrNull,
  ipKeyPart,
  peekQuotaExceeded,
  resetQuota,
} from "@/lib/rate-limit";

const changeSchema = z
  .object({ currentPassword: z.string().max(1024), password: z.string().max(1024) })
  .strict();

/**
 * Changement volontaire du mot de passe (V6.2.2) : utilisateur connecté, mot de
 * passe actuel exigé, politique appliquée, sessions et clés API révoquées.
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const userId = session.user.id;

  const userKey = `pwd-change:user:${userId}`;
  const ip = getClientIpOrNull(req);
  const ipKey = ip ? `pwd-change:${ipKeyPart(ip)}` : null;
  if (
    (await peekQuotaExceeded(userKey, AUTH_FAILURE_TIERS)) ||
    (ipKey && (await peekQuotaExceeded(ipKey, AUTH_IP_TIERS)))
  ) {
    auditSecurity("login_rate_limited", { userId, result: "denied", request: req });
    return NextResponse.json({ error: "Trop de tentatives. Réessayez plus tard." }, { status: 429 });
  }

  const parsedBody = await parseJson(req, changeSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const { currentPassword, password } = parsedBody.data;
  if (currentPassword.length === 0) {
    return NextResponse.json({ error: "Mot de passe actuel requis" }, { status: 400 });
  }
  const check = validateNewPassword(password, {
    email: session.user.email,
    name: session.user.name,
  });
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: 400 });
  }

  const [user] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  // Compte sans mot de passe local (LDAP, SSO) : rien à changer ici.
  if (!user?.passwordHash) {
    return NextResponse.json({ error: "Aucun mot de passe local sur ce compte" }, { status: 403 });
  }
  const valid = await verifyPassword(currentPassword, user.passwordHash);
  if (!valid) {
    await consumeQuota(userKey, AUTH_FAILURE_TIERS);
    if (ipKey) await consumeQuota(ipKey, AUTH_IP_TIERS);
    auditSecurity("password_change", { userId, result: "failure", request: req });
    return NextResponse.json({ error: "Mot de passe actuel incorrect" }, { status: 403 });
  }
  if (currentPassword === password) {
    return NextResponse.json(
      { error: "Le nouveau mot de passe doit différer de l'actuel" },
      { status: 400 },
    );
  }

  await resetQuota(userKey, AUTH_FAILURE_TIERS);
  const passwordHash = await hashPassword(password);
  await db
    .update(users)
    .set({ passwordHash, mustResetPassword: false, tokenInvalidatedAt: new Date() })
    .where(eq(users.id, userId));

  await revokeAllUserAuthSessions(userId);
  await revokeUserApiKeys(userId);
  auditSecurity("password_change", { userId, result: "success", request: req });

  return NextResponse.json({ ok: true });
}
