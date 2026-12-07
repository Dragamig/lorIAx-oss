import { apiError } from "@/lib/api/response";

export const MAX_API_BODY_BYTES = 1024 * 1024;

/**
 * Lit un corps JSON borné à 1 Mo : Content-Length d'abord, puis mesure du texte
 * réel (l'en-tête peut être absent ou menteur). 413 si trop gros, 400 si JSON invalide.
 */
export async function readJsonBody(
  request: Request,
): Promise<{ body: unknown } | { error: ReturnType<typeof apiError> }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_API_BODY_BYTES) {
    return { error: apiError("Corps trop volumineux (1 Mo maximum)", 413) };
  }
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_API_BODY_BYTES) {
      return { error: apiError("Corps trop volumineux (1 Mo maximum)", 413) };
    }
    return { body: JSON.parse(raw) };
  } catch {
    return { error: apiError("Corps JSON invalide", 400) };
  }
}
