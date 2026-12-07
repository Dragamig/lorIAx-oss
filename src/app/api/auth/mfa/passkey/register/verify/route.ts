import { NextResponse } from "next/server";
import { clearAuthUserStateCache } from "@/lib/auth";
import { completePasskeyEnrollment } from "@/lib/auth/mfa/service";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { readBody, requireMfaUser, revokeOtherSessions } from "../../../guard";

/** Vérifie l'attestation, active la clé et livre les codes de secours (une fois, au premier facteur). */
export async function POST(req: Request) {
  const user = await requireMfaUser();
  if (user instanceof NextResponse) return user;
  const body = await readBody(req);
  if (!body.response || typeof body.response !== "object") {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }

  try {
    const name = typeof body.name === "string" ? body.name : undefined;
    const result = await completePasskeyEnrollment(
      user.id,
      body.response,
      name,
      typeof body.emailCode === "string" ? body.emailCode : undefined,
    );
    if (!result.ok) {
      if (result.reason === "email_proof") {
        return NextResponse.json(
          { error: "Code reçu par e-mail incorrect ou expiré", code: "email_proof_required" },
          { status: 403 },
        );
      }
      return NextResponse.json({ error: "Clé d'accès refusée", code: "invalid_passkey" }, { status: 400 });
    }
    clearAuthUserStateCache(user.id);
    await revokeOtherSessions(user);
    return NextResponse.json({ ok: true, backupCodes: result.backupCodes });
  } catch (err) {
    return safeErrorResponse(err, { context: "mfa/passkey/register/verify" });
  }
}
