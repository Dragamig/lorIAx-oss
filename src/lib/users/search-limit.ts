const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

/** Borne `limit` entre 1 et 50 ; valeur absente ou non numérique : 10. */
export function parseSearchLimit(raw: string | null): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, n));
}
