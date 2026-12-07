import { NextResponse } from "next/server";

/** Marge d'encodage multipart ajoutée au plafond de fichier. */
export const BODY_MARGIN_BYTES = 1024 * 1024;

/**
 * Refus précoce (ASVS V5.2.1, V5.4.3) : `formData()` charge le corps entier en
 * mémoire, donc le rejet doit précéder toute lecture. Renvoie une réponse 413
 * si `Content-Length` est absent, invalide ou supérieur au plafond (plus la
 * marge d'encodage), sinon `null`.
 */
export function rejectOversizedBody(request: Request, maxFileBytes: number): NextResponse | null {
  const raw = request.headers.get("content-length");
  const declared = raw === null || raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(declared) || declared < 0 || declared > maxFileBytes + BODY_MARGIN_BYTES) {
    return NextResponse.json({ error: "Fichier trop volumineux" }, { status: 413 });
  }
  return null;
}
