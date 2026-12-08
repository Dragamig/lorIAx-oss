import { NextResponse } from "next/server";
import { clearAuthUserStateCache } from "@/lib/auth";
import { completeTotpEnrollment } from "@/lib/auth/mfa/service";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { readBody, requireMfaUser, revokeOtherSessions } from "../../guard";

/** Vérifie le premier code, active le facteur et livre les codes de secours (une fois). */
export async function POST(req: Request) {
  const user = await requireMfaUser();
  if (user instanceof NextResponse) return user;
  const body = await readBody(req);
  if (typeof body.factorId !== "string" || typeof body.code !== "string") {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }

  try {
    const result = await completeTotpEnrollment(
      user.id,
      body.factorId,
      body.code,
      typeof body.emailCode === "string" ? body.emailCode : undefined,
    );
    if (!result.ok) {
      if (result.reason === "email_proof") {
        return NextResponse.json(
          { error: "Code reçu par e-mail incorrect ou expiré", code: "email_proof_required" },
          { status: 403 },
        );
      }
      return result.reason === "not_found"
        ? NextResponse.json({ error: "Enrôlement introuvable" }, { status: 404 })
        : NextResponse.json({ error: "Code incorrect", code: "invalid_code" }, { status: 400 });
    }
    // L'obligation admin se lève au prochain rafraîchissement du jeton.
    clearAuthUserStateCache(user.id);
    await revokeOtherSessions(user);
    return NextResponse.json({ ok: true, backupCodes: result.backupCodes });
  } catch (err) {
    return safeErrorResponse(err, { context: "mfa/totp/verify" });
  }
}
