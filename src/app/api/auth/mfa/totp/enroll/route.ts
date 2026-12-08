import { NextResponse } from "next/server";
import { beginTotpEnrollment } from "@/lib/auth/mfa/service";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { issueEnrollmentProof } from "@/lib/auth/mfa/enroll-proof";
import { readBody, requireMfaUser, requireReauth } from "../../guard";

/** Début d'enrôlement TOTP : secret, URI otpauth et QR. Mot de passe requis. */
export async function POST(req: Request) {
  const user = await requireMfaUser();
  if (user instanceof NextResponse) return user;
  const body = await readBody(req);
  const denied = await requireReauth(user.id, body, user.authTime);
  if (denied) return denied;

  try {
    const name = typeof body.name === "string" ? body.name : undefined;
    const begin = await beginTotpEnrollment(user.id, user.email, name);
    const proof = await issueEnrollmentProof(user.id, user.email);
    return NextResponse.json({ ...begin, emailProofRequired: proof.required, emailProofSent: proof.sent });
  } catch (err) {
    return safeErrorResponse(err, { context: "mfa/totp/enroll" });
  }
}
