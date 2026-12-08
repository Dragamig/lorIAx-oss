import { NextResponse } from "next/server";
import { beginPasskeyRegistration } from "@/lib/auth/mfa/passkey";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { issueEnrollmentProof } from "@/lib/auth/mfa/enroll-proof";
import { readBody, requireMfaUser, requireReauth } from "../../../guard";

/** Options d'enrôlement d'une clé d'accès (défi à usage unique). Mot de passe requis. */
export async function POST(req: Request) {
  const user = await requireMfaUser();
  if (user instanceof NextResponse) return user;
  const body = await readBody(req);
  const denied = await requireReauth(user.id, body, user.authTime);
  if (denied) return denied;

  try {
    const options = await beginPasskeyRegistration(user.id, user.email);
    const proof = await issueEnrollmentProof(user.id, user.email);
    return NextResponse.json({ ...options, emailProofRequired: proof.required, emailProofSent: proof.sent });
  } catch (err) {
    return safeErrorResponse(err, { context: "mfa/passkey/register/options" });
  }
}
