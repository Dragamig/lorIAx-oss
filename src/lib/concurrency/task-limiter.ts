/**
 * In-process concurrency limiter for heavy tasks (ASVS V15.2.2): database
 * restore, transcription. Each limiter is registered on globalThis so the
 * Next.js bundles and server.ts share one instance per name in the process.
 *
 * Scope: one application container. Several replicas would each have their
 * own limiter (documented in docs/securite/politique-dependances.md).
 */

export class TaskQueueFullError extends Error {
  constructor(readonly limiterName: string) {
    super(`File « ${limiterName} » pleine, réessayer plus tard`);
    this.name = "TaskQueueFullError";
  }
}

export interface TaskLimiterOptions {
  /** Tasks allowed to run at the same time (at least 1). */
  concurrency: number;
  /** Tasks allowed to wait; beyond, run() rejects with TaskQueueFullError. */
  maxQueue: number;
}

export interface TaskLimiter {
  readonly name: string;
  readonly active: number;
  readonly pending: number;
  /** Runs fn when a slot is free, waiting in the queue if needed. */
  run<T>(fn: () => Promise<T>): Promise<T>;
  /** Takes a slot without waiting; returns its release function, or null when busy. */
  tryAcquire(): (() => void) | null;
}

export function createTaskLimiter(name: string, options: TaskLimiterOptions): TaskLimiter {
  const concurrency = Math.max(1, Math.floor(options.concurrency));
  const maxQueue = Math.max(0, Math.floor(options.maxQueue));
  let active = 0;
  const waiting: Array<() => void> = [];

  function releaseOnce(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = waiting.shift();
      // The slot passes straight to the next waiter: active stays the same.
      if (next) next();
      else active--;
    };
  }

  function tryAcquire(): (() => void) | null {
    if (active >= concurrency) return null;
    active++;
    return releaseOnce();
  }

  async function acquire(): Promise<() => void> {
    const release = tryAcquire();
    if (release) return release;
    if (waiting.length >= maxQueue) throw new TaskQueueFullError(name);
    await new Promise<void>((resolve) => waiting.push(resolve));
    return releaseOnce();
  }

  return {
    name,
    get active() {
      return active;
    },
    get pending() {
      return waiting.length;
    },
    async run<T>(fn: () => Promise<T>): Promise<T> {
      const release = await acquire();
      try {
        return await fn();
      } finally {
        release();
      }
    },
    tryAcquire,
  };
}

const REGISTRY_KEY = Symbol.for("loriax.taskLimiters");

/** Shared limiter for a name; options apply on first creation only. */
export function getTaskLimiter(name: string, options: TaskLimiterOptions): TaskLimiter {
  const store = globalThis as unknown as Record<symbol, Map<string, TaskLimiter> | undefined>;
  const registry = (store[REGISTRY_KEY] ??= new Map<string, TaskLimiter>());
  let limiter = registry.get(name);
  if (!limiter) {
    limiter = createTaskLimiter(name, options);
    registry.set(name, limiter);
  }
  return limiter;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** One restore at a time, no queue: a second request is refused (409). */
export function getRestoreLimiter(): TaskLimiter {
  return getTaskLimiter("restauration", { concurrency: 1, maxQueue: 0 });
}

/**
 * Transcriptions (meetings, voice notes, media): TRANSCRIPTION_CONCURRENCY
 * at once (default 2), TRANSCRIPTION_MAX_QUEUE waiting (default 20).
 */
export function getTranscriptionLimiter(env: Record<string, string | undefined> = process.env): TaskLimiter {
  return getTaskLimiter("transcription", {
    concurrency: positiveInt(env.TRANSCRIPTION_CONCURRENCY, 2),
    maxQueue: positiveInt(env.TRANSCRIPTION_MAX_QUEUE, 20),
  });
}
