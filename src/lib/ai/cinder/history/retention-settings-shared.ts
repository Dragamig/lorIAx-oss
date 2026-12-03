export const HISTORY_RETENTION_MIN = 7;
export const HISTORY_RETENTION_MAX = 365;
export const HISTORY_RETENTION_DEFAULT = 30;

export type HistoryRetentionSettings = { retentionDays: number };

export function historyRetentionKey(orgId: string): string {
  return `ai_history:${orgId}`;
}

export function isValidRetentionDays(v: unknown): v is number {
  return (
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= HISTORY_RETENTION_MIN &&
    v <= HISTORY_RETENTION_MAX
  );
}

/** Toute valeur stockée invalide vaut le défaut : jamais une purge plus courte que le minimum. */
export function normalizeHistoryRetention(raw: unknown): HistoryRetentionSettings {
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const days = (raw as Record<string, unknown>).retentionDays;
    if (isValidRetentionDays(days)) return { retentionDays: days };
  }
  return { retentionDays: HISTORY_RETENTION_DEFAULT };
}

/** Texte d'un champ numérique : entier décimal sans signe ni décimale, bornes incluses. */
export function isValidRetentionInput(text: string): boolean {
  return /^[0-9]{1,3}$/.test(text) && isValidRetentionDays(Number(text));
}
