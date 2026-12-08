/** Clés interdites dans les fusions et les chemins pointés (pollution de prototype). */
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}

/** Object.assign sans les clés interdites (propres uniquement). */
export function safeAssign<T extends Record<string, unknown>>(
  target: T,
  source: Record<string, unknown> | null | undefined,
): T {
  if (!source || typeof source !== "object") return target;
  for (const key of Object.keys(source)) {
    if (isForbiddenKey(key)) continue;
    (target as Record<string, unknown>)[key] = source[key];
  }
  return target;
}

/** Écriture d'une clé dynamique, ignorée si la clé est interdite. */
export function safeSet(target: Record<string, unknown>, key: string, value: unknown): void {
  if (isForbiddenKey(key)) return;
  target[key] = value;
}
