/**
 * Outils des passes de réévaluation WebSocket (I2). Module sans dépendance :
 * importable depuis server.ts sans toucher à next/headers.
 */

/** Concurrence par défaut des contrôles d'une passe. */
export const WS_REVALIDATE_CONCURRENCY = 10;

/** Exécute `fn` sur chaque élément avec au plus `limit` appels simultanés. Ne lève jamais d'erreur de `fn`. */
export async function runBounded<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.max(1, Math.min(limit, queue.length)) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      try {
        await fn(item);
      } catch {
        /* un contrôle en échec ne bloque pas les autres */
      }
    }
  });
  await Promise.all(workers);
}

/**
 * Enveloppe une passe périodique : une nouvelle passe n'est pas lancée tant que
 * la précédente tourne. `onOverrun` est appelé à chaque passe sautée.
 */
export function createReentrancyGuard(onOverrun?: () => void) {
  let running = false;
  return async (pass: () => Promise<unknown>): Promise<boolean> => {
    if (running) {
      onOverrun?.();
      return false;
    }
    running = true;
    try {
      await pass();
      return true;
    } finally {
      running = false;
    }
  };
}
