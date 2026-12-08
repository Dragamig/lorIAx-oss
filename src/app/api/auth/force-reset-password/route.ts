import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
import { revokeAllUserAuthSessions } from "@/lib/auth/session-store";
import { NextResponse } from "next/server";
import { hashPassword, verifyPassword } from "@/lib/auth/password-hash";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { revokeUserApiKeys } from "@/lib/auth/revoke-sessions";
import { validateNewPassword } from "@/lib/auth/password-policy";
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

const forceResetSchema = z
  .object({ password: z.string().max(1024), currentPassword: z.string().max(1024) })
  .strict();

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  // Quota des échecs sur le mot de passe actuel : par compte et par adresse.
  // Consultation avant tout calcul bcrypt ; seuls les échecs consomment.
  const userKey = `force-reset:user:${session.user.id}`;
  const ip = getClientIpOrNull(req);
  const ipKey = ip ? `force-reset:${ipKeyPart(ip)}` : null;
  if (
    (await peekQuotaExceeded(userKey, AUTH_FAILURE_TIERS)) ||
    (ipKey && (await peekQuotaExceeded(ipKey, AUTH_IP_TIERS)))
  ) {
    auditSecurity("login_rate_limited", { userId: session.user.id, result: "denied", request: req });
    return NextResponse.json({ error: "Trop de tentatives. Réessayez plus tard." }, { status: 429 });
  }

  const parsedBody = await parseJson(req, forceResetSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const { password, currentPassword } = parsedBody.data;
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
    .select({ passwordHash: users.passwordHash, mustResetPassword: users.mustResetPassword })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);
  if (!user?.mustResetPassword) {
    return NextResponse.json({ error: "Changement forcé non applicable" }, { status: 403 });
  }
  const valid = user.passwordHash
    ? await verifyPassword(currentPassword, user.passwordHash)
    : false;
  if (!valid) {
    await consumeQuota(userKey, AUTH_FAILURE_TIERS);
    if (ipKey) await consumeQuota(ipKey, AUTH_IP_TIERS);
    auditSecurity("password_force_reset", { userId: session.user.id, result: "failure", request: req });
    return NextResponse.json({ error: "Mot de passe actuel incorrect" }, { status: 403 });
  }
  if (currentPassword === password) {
    return NextResponse.json(
      { error: "Le nouveau mot de passe doit différer de l'actuel" },
      { status: 400 },
    );
  }

  await resetQuota(userKey, AUTH_FAILURE_TIERS);
  const passwordHash = await hashPassword(password as string);
  await db
    .update(users)
    .set({ passwordHash, mustResetPassword: false, tokenInvalidatedAt: new Date() })
    .where(eq(users.id, session.user.id));

  await revokeAllUserAuthSessions(session.user.id);
  await revokeUserApiKeys(session.user.id);
  auditSecurity("password_force_reset", { userId: session.user.id, result: "success", request: req });

  return NextResponse.json({ ok: true });
}
