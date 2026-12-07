import { beforeEach, describe, expect, it } from "vitest";
import { __resetRateLimitBackendForTests } from "@/lib/rate-limit";
import { limitUserRoute } from "./route-rate-limit";

describe("limitUserRoute", () => {
  beforeEach(() => __resetRateLimitBackendForTests());
  it("laisse passer puis refuse en 429 avec Retry-After, par utilisateur", async () => {
    const cfg = { maxRequests: 2, windowMs: 60_000 };
    expect(await limitUserRoute("t", "u1", cfg)).toBeNull();
    expect(await limitUserRoute("t", "u1", cfg)).toBeNull();
    const res = await limitUserRoute("t", "u1", cfg);
    expect(res?.status).toBe(429);
    expect(res?.headers.get("Retry-After")).toBeTruthy();
    expect(await limitUserRoute("t", "u2", cfg)).toBeNull();
  });
});
