import { NextResponse } from "next/server";
import { generateBackupCodes, hasVerifiedFactor } from "@/lib/auth/mfa/service";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { readBody, requireMfaUser, requireReauth, revokeOtherSessions } from "../guard";

/** Régénère les 10 codes de secours (les anciens sont invalidés). Mot de passe requis. */
export async function POST(req: Request) {
  const user = await requireMfaUser();
  if (user instanceof NextResponse) return user;
  const body = await readBody(req);
  const denied = await requireReauth(user.id, body, user.authTime);
  if (denied) return denied;

  try {
    if (!(await hasVerifiedFactor(user.id))) {
      return NextResponse.json({ error: "Aucun facteur actif", code: "no_factor" }, { status: 409 });
    }
    const backupCodes = await generateBackupCodes(user.id);
    await revokeOtherSessions(user);
    return NextResponse.json({ backupCodes });
  } catch (err) {
    return safeErrorResponse(err, { context: "mfa/backup-codes" });
  }
}
