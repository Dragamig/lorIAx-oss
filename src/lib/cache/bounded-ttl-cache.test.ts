import { describe, it, expect, vi } from "vitest";
import { BoundedTtlCache } from "./bounded-ttl-cache";

describe("BoundedTtlCache", () => {
  it("reste borné à 1000 entrées et évince la plus ancienne", () => {
    const c = new BoundedTtlCache<number>(1000, 60_000);
    for (let i = 0; i <= 1000; i++) c.set(`k${i}`, i);
    expect(c.size).toBe(1000);
    expect(c.get("k0")).toBeUndefined();
    expect(c.get("k1000")).toBe(1000);
  });

  it("expire après le TTL", () => {
    vi.useFakeTimers();
    const c = new BoundedTtlCache<number>(10, 1000);
    c.set("a", 1);
    vi.advanceTimersByTime(1001);
    expect(c.get("a")).toBeUndefined();
    expect(c.size).toBe(0);
    vi.useRealTimers();
  });

  it("borne aussi la mémoire retenue en octets", () => {
    const cache = new BoundedTtlCache<string>(1000, 60_000, { maxBytes: 10_000, sizeOf: (v) => v.length });
    for (let i = 0; i < 50; i++) cache.set(`k${i}`, "x".repeat(1000));
    expect(cache.bytes).toBeLessThanOrEqual(10_000);
    expect(cache.size).toBeLessThan(10);
    expect(cache.get("k49")).toBeDefined();
    expect(cache.get("k0")).toBeUndefined();
  });

  it("ne retient pas une entrée plus grosse que le plafond", () => {
    const cache = new BoundedTtlCache<string>(10, 60_000, { maxBytes: 1000, sizeOf: (v) => v.length });
    cache.set("gros", "x".repeat(5000));
    expect(cache.size).toBe(0);
    expect(cache.bytes).toBe(0);
  });
});
