import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
import { revokeAllUserAuthSessions } from "@/lib/auth/session-store";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { revokeUserApiKeys } from "@/lib/auth/revoke-sessions";
import { validateNewPassword } from "@/lib/auth/password-policy";
import { auditSecurity } from "@/lib/audit/security-events";

const forceResetSchema = z
  .object({ password: z.string().max(1024), currentPassword: z.string().max(1024) })
  .strict();

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const parsedBody = await parseJson(req, forceResetSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const { password, currentPassword } = parsedBody.data;
  if (currentPassword.length === 0) {
    return NextResponse.json({ error: "Mot de passe actuel requis" }, { status: 400 });
  }
  const check = validateNewPassword(password);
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
    ? await bcrypt.compare(currentPassword, user.passwordHash)
    : false;
  if (!valid) {
    auditSecurity("password_force_reset", { userId: session.user.id, result: "failure", request: req });
    return NextResponse.json({ error: "Mot de passe actuel incorrect" }, { status: 403 });
  }
  if (currentPassword === password) {
    return NextResponse.json(
      { error: "Le nouveau mot de passe doit différer de l'actuel" },
      { status: 400 },
    );
  }

  const passwordHash = await bcrypt.hash(password as string, 12);
  await db
    .update(users)
    .set({ passwordHash, mustResetPassword: false, tokenInvalidatedAt: new Date() })
    .where(eq(users.id, session.user.id));

  await revokeAllUserAuthSessions(session.user.id);
  await revokeUserApiKeys(session.user.id);
  auditSecurity("password_force_reset", { userId: session.user.id, result: "success", request: req });

  return NextResponse.json({ ok: true });
}
