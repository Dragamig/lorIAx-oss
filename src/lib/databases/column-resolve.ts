export type ResolveResult<T> = { ok: true; col: T } | { ok: false; error: string } | { ok: false; error: null };

/**
 * Résout une clé de colonne. Règle : l'id exact gagne toujours sur le nom (un nom
 * égal à l'id d'une autre colonne ne détourne donc pas la résolution). Sinon le nom
 * doit être unique : plusieurs colonnes du même nom donnent une erreur explicite.
 * `error: null` signifie colonne introuvable (message laissé à l'appelant).
 */
export function resolveColumn<T extends { id: string; name: string }>(
  key: string,
  columns: readonly T[],
): ResolveResult<T> {
  const byId = columns.find((c) => c.id === key);
  if (byId) return { ok: true, col: byId };
  const named = columns.filter((c) => c.name === key);
  if (named.length > 1) return { ok: false, error: `Nom de colonne ambigu : ${key}, utilisez l'id` };
  if (named.length === 1) return { ok: true, col: named[0] };
  return { ok: false, error: null };
}
