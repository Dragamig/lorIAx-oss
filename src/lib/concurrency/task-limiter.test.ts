import { describe, expect, it } from "vitest";
import {
  createTaskLimiter,
  getTaskLimiter,
  getTranscriptionLimiter,
  TaskQueueFullError,
} from "./task-limiter";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe("createTaskLimiter", () => {
  it("runs at most `concurrency` tasks and queues the rest in order", async () => {
    const limiter = createTaskLimiter("t", { concurrency: 2, maxQueue: 5 });
    const gates = [deferred(), deferred(), deferred()];
    const order: number[] = [];
    const runs = gates.map((g, i) =>
      limiter.run(async () => {
        order.push(i);
        await g.promise;
        return i;
      }),
    );
    await Promise.resolve();
    expect(limiter.active).toBe(2);
    expect(limiter.pending).toBe(1);
    expect(order).toEqual([0, 1]);

    gates[0].resolve();
    await runs[0];
    await Promise.resolve();
    expect(order).toEqual([0, 1, 2]);
    expect(limiter.active).toBe(2);

    gates[1].resolve();
    gates[2].resolve();
    await expect(Promise.all(runs)).resolves.toEqual([0, 1, 2]);
    expect(limiter.active).toBe(0);
    expect(limiter.pending).toBe(0);
  });

  it("rejects beyond the queue bound", async () => {
    const limiter = createTaskLimiter("t", { concurrency: 1, maxQueue: 1 });
    const gate = deferred();
    const first = limiter.run(() => gate.promise);
    const second = limiter.run(async () => "second");
    await expect(limiter.run(async () => "third")).rejects.toBeInstanceOf(TaskQueueFullError);
    gate.resolve();
    await first;
    await expect(second).resolves.toBe("second");
  });

  it("frees the slot when the task throws", async () => {
    const limiter = createTaskLimiter("t", { concurrency: 1, maxQueue: 0 });
    await expect(limiter.run(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(limiter.active).toBe(0);
    await expect(limiter.run(async () => "ok")).resolves.toBe("ok");
  });

  it("tryAcquire refuses while busy and release is idempotent", () => {
    const limiter = createTaskLimiter("t", { concurrency: 1, maxQueue: 0 });
    const release = limiter.tryAcquire();
    expect(release).not.toBeNull();
    expect(limiter.tryAcquire()).toBeNull();
    release!();
    release!();
    expect(limiter.active).toBe(0);
    expect(limiter.tryAcquire()).not.toBeNull();
  });
});

describe("shared limiters", () => {
  it("returns the same instance for a name", () => {
    const a = getTaskLimiter("shared-test", { concurrency: 1, maxQueue: 0 });
    const b = getTaskLimiter("shared-test", { concurrency: 9, maxQueue: 9 });
    expect(a).toBe(b);
  });

  it("reads transcription bounds from the environment on first use", async () => {
    const limiter = getTranscriptionLimiter({ TRANSCRIPTION_CONCURRENCY: "1", TRANSCRIPTION_MAX_QUEUE: "1" });
    const gate = deferred();
    const first = limiter.run(() => gate.promise);
    const second = limiter.run(async () => undefined);
    await expect(limiter.run(async () => undefined)).rejects.toBeInstanceOf(TaskQueueFullError);
    gate.resolve();
    await Promise.all([first, second]);
  });
});
