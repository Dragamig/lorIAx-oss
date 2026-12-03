import { NextResponse } from "next/server";
import type { z } from "zod";

/** Taille maximale par défaut d'un corps JSON (1 Mo). */
export const DEFAULT_MAX_JSON_BYTES = 1_000_000;

export type ParseJsonResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: NextResponse };

type Envelope = "default" | "v1";

function bad(status: number, error: string, issues: unknown[] = [], envelope: Envelope = "default") {
  const body = envelope === "v1" ? { success: false, error, issues } : { error, issues };
  return { ok: false as const, response: NextResponse.json(body, { status }) };
}

/**
 * Lit le corps en flux en le bornant à `maxBytes`. Retourne `null` dès que la
 * limite est dépassée (le flux est alors annulé, le reste n'est jamais lu).
 */
export async function readBodyBounded(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf-8");
}

/**
 * Lit le corps JSON d'une requête et le valide contre un schéma zod.
 * Réponse générique en cas d'échec : 400 (JSON invalide ou schéma non
 * respecté), 413 (corps trop volumineux). Les `issues` ne contiennent que le
 * chemin et le code, jamais la valeur reçue. Utiliser `.strict()` sur le
 * schéma pour rejeter les champs inconnus.
 */
export async function parseJson<S extends z.ZodType>(
  request: Request,
  schema: S,
  opts: { maxBytes?: number; envelope?: Envelope } = {},
): Promise<ParseJsonResult<z.infer<S>>> {
  const max = opts.maxBytes ?? DEFAULT_MAX_JSON_BYTES;
  const env = opts.envelope ?? "default";
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    return bad(413, "Corps de requête trop volumineux", [], env);
  }
  let text: string | null;
  try {
    text = await readBodyBounded(request, max);
  } catch {
    return bad(400, "Corps de requête illisible", [], env);
  }
  if (text === null) return bad(413, "Corps de requête trop volumineux", [], env);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return bad(400, "JSON invalide", [], env);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return bad(
      400,
      "Requête invalide",
      parsed.error.issues.map((i) => ({ path: i.path.join("."), code: i.code })),
      env,
    );
  }
  return { ok: true, data: parsed.data };
}
