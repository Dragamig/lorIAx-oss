import { describe, expect, it, vi } from "vitest";
import { createReentrancyGuard, runBounded } from "./ws-pass";

describe("runBounded (I2)", () => {
  it("n'excède pas la concurrence demandée et traite tout", async () => {
    let active = 0;
    let max = 0;
    let done = 0;
    await runBounded(Array.from({ length: 30 }, (_, i) => i), 4, async () => {
      active += 1;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 2));
      active -= 1;
      done += 1;
    });
    expect(done).toBe(30);
    expect(max).toBeLessThanOrEqual(4);
    expect(max).toBeGreaterThan(1);
  });
  it("une erreur sur un élément ne bloque pas les autres", async () => {
    const seen: number[] = [];
    await runBounded([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error("x");
      seen.push(n);
    });
    expect(seen.sort()).toEqual([1, 3]);
  });
});

describe("createReentrancyGuard (I2)", () => {
  it("saute une passe tant que la précédente tourne, puis repart", async () => {
    const over = vi.fn();
    const guard = createReentrancyGuard(over);
    let release!: () => void;
    const pass = vi.fn(() => new Promise<void>((r) => (release = r)));
    const first = guard(pass);
    expect(await guard(pass)).toBe(false);
    expect(over).toHaveBeenCalledTimes(1);
    expect(pass).toHaveBeenCalledTimes(1);
    release();
    expect(await first).toBe(true);
    const second = guard(async () => {});
    expect(await second).toBe(true);
  });
  it("libère la garde même si la passe échoue", async () => {
    const guard = createReentrancyGuard();
    await expect(guard(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await guard(async () => {})).toBe(true);
  });
});
