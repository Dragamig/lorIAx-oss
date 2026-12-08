/**
 * Expédition optionnelle des lignes de journal vers un collecteur HTTP (ASVS V16.4.3).
 * Désactivée tant que `LOG_SHIP_URL` est absente. Aucune dépendance : un POST NDJSON
 * par lot, file bornée (les plus anciennes lignes sont abandonnées), jamais d'exception
 * ni d'appel au logger (pas de récursion), échecs comptés et signalés au plus une fois
 * par minute sur la sortie d'erreur.
 *
 * Fiabilité (V16.4.3) : un lot en échec est remis en tête de file (sans dépasser la borne)
 * et réessayé avec une attente exponentielle plafonnée ; au bout de `maxRetries` échecs
 * consécutifs il est abandonné et compté. À l'arrêt du processus, `shutdown` vide la file
 * en un temps borné (voir `logger.ts`, branché sur SIGTERM et SIGINT par `server.ts`).
 */

export interface ShipperOptions {
  url: string;
  token?: string;
  flushMs?: number;
  maxBatch?: number;
  maxQueue?: number;
  timeoutMs?: number;
  /** Échecs consécutifs avant abandon d'un lot (défaut 5). */
  maxRetries?: number;
  /** Attente de base avant une nouvelle tentative, doublée à chaque échec, plafonnée à 60 s (défaut 1 s). */
  backoffMs?: number;
  fetchImpl?: typeof fetch;
}

export interface Shipper {
  write(line: string): void;
  flush(): Promise<void>;
  stats(): { queued: number; dropped: number; failures: number };
  stop(): void;
  /** Arrête le minuteur puis vide la file, sans attente de reprise, en `timeoutMs` au plus. Ne lève jamais. */
  shutdown(timeoutMs?: number): Promise<void>;
}

export function createShipper(opts: ShipperOptions): Shipper {
  const flushMs = opts.flushMs ?? 5_000;
  const maxBatch = opts.maxBatch ?? 200;
  const maxQueue = opts.maxQueue ?? 5_000;
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const maxRetries = opts.maxRetries ?? 5;
  const backoffMs = opts.backoffMs ?? 1_000;
  const doFetch = opts.fetchImpl ?? fetch;
  let queue: string[] = [];
  let dropped = 0;
  let failures = 0;
  let inFlight: Promise<void> | null = null;
  let lastWarn = 0;
  let consecutiveFailures = 0;
  let retryAt = 0;
  let stopping = false;

  const warn = (msg: string) => {
    const now = Date.now();
    if (now - lastWarn < 60_000) return;
    lastWarn = now;
    process.stderr.write(`[log-ship] ${msg}\n`);
  };

  /** Remet un lot en tête de file ; si la borne est dépassée, les lignes les plus anciennes sont abandonnées. */
  function requeue(batch: string[]): void {
    queue = batch.concat(queue);
    if (queue.length > maxQueue) {
      dropped += queue.length - maxQueue;
      queue = queue.slice(queue.length - maxQueue);
    }
  }

  async function sendOnce(force: boolean, deadline: number): Promise<void> {
    while (queue.length > 0) {
      if (!force && Date.now() < retryAt) return;
      const remaining = deadline - Date.now();
      if (force && remaining <= 0) return;
      const batch = queue.splice(0, maxBatch);
      try {
        const res = await doFetch(opts.url, {
          method: "POST",
          headers: {
            "content-type": "application/x-ndjson",
            ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
          },
          body: batch.map((l) => l.trimEnd()).join("\n") + "\n",
          signal: AbortSignal.timeout(force ? Math.max(1, Math.min(timeoutMs, remaining)) : timeoutMs),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        consecutiveFailures = 0;
        retryAt = 0;
      } catch (err) {
        failures++;
        consecutiveFailures++;
        if (consecutiveFailures > maxRetries) {
          dropped += batch.length;
          consecutiveFailures = 0;
          retryAt = 0;
          warn(`expédition échouée (${(err as Error).message}), ${batch.length} lignes abandonnées après ${maxRetries} reprises`);
        } else {
          requeue(batch);
          retryAt = Date.now() + Math.min(backoffMs * 2 ** (consecutiveFailures - 1), 60_000);
          warn(`expédition échouée (${(err as Error).message}), nouvelle tentative ${consecutiveFailures}/${maxRetries}`);
        }
        return;
      }
    }
  }

  function flush(): Promise<void> {
    if (!inFlight) {
      inFlight = sendOnce(false, Infinity).finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  async function shutdown(timeoutMs = 3_000): Promise<void> {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    const deadline = Date.now() + timeoutMs;
    try {
      await Promise.race([
        (async () => {
          await inFlight?.catch(() => undefined);
          await sendOnce(true, deadline);
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs).unref?.()),
      ]);
    } catch {
      // Jamais d'exception à l'arrêt.
    }
  }

  const timer = setInterval(() => void flush(), flushMs);
  timer.unref?.();

  return {
    write(line: string) {
      queue.push(line);
      if (queue.length > maxQueue) {
        dropped += queue.length - maxQueue;
        queue = queue.slice(queue.length - maxQueue);
      }
    },
    flush,
    stats: () => ({ queued: queue.length, dropped, failures }),
    stop: () => clearInterval(timer),
    shutdown,
  };
}

/** Expéditeur configuré par l'environnement, `null` si `LOG_SHIP_URL` est absente ou invalide. */
export function shipperFromEnv(env: NodeJS.ProcessEnv = process.env): Shipper | null {
  const url = env.LOG_SHIP_URL?.trim();
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("protocole");
    if (env.NODE_ENV === "production" && u.protocol !== "https:") {
      process.stderr.write("[log-ship] LOG_SHIP_URL doit être en https en production : expédition désactivée\n");
      return null;
    }
  } catch {
    process.stderr.write("[log-ship] LOG_SHIP_URL invalide : expédition désactivée\n");
    return null;
  }
  const flushMs = Number(env.LOG_SHIP_FLUSH_MS);
  return createShipper({
    url,
    token: env.LOG_SHIP_TOKEN?.trim() || undefined,
    flushMs: Number.isFinite(flushMs) && flushMs >= 500 ? flushMs : undefined,
  });
}
