import { NextResponse } from "next/server";
import { passkeyLoginOptions } from "@/lib/auth";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { readBody } from "../../../guard";

/**
 * Options d'authentification par clé d'accès, après un mot de passe correct.
 * Refus uniforme (401) : mot de passe faux, quota dépassé ou compte sans clé.
 */
export async function POST(req: Request) {
  const body = await readBody(req);
  if (typeof body.email !== "string" || typeof body.password !== "string" || !body.email || !body.password) {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }
  try {
    const options = await passkeyLoginOptions(body.email, body.password, req);
    if (!options) return NextResponse.json({ error: "Refusé" }, { status: 401 });
    return NextResponse.json(options);
  } catch (err) {
    return safeErrorResponse(err, { context: "mfa/passkey/login/options" });
  }
}
