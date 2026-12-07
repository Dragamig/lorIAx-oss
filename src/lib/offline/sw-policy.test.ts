import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALLOWED_RUNTIME_CACHES, isNeverCachedPath } from "./sw-policy";

describe("politique de cache du service worker", () => {
  it("ne met jamais en cache l'API ni les canaux temps réel", () => {
    for (const p of ["/api/spaces", "/api/documents/1", "/api/user/avatar", "/api/auth/session", "/ws/collab"]) {
      expect(isNeverCachedPath(p)).toBe(true);
    }
    expect(isNeverCachedPath("/fr/offline")).toBe(false);
    expect(isNeverCachedPath("/loriax-files/a.png")).toBe(false);
  });

  it("n'autorise ni cache d'API ni cache de pages", () => {
    expect([...ALLOWED_RUNTIME_CACHES].sort()).toEqual(["google-fonts", "s3-images"]);
  });

  it("sw.ts : plus de cache api-spaces ni pages-v2, NetworkOnly sur l'API avant defaultCache", () => {
    const src = readFileSync(join(process.cwd(), "src/sw.ts"), "utf8");
    expect(src).not.toContain("api-spaces");
    expect(src).not.toContain("pages-v2");
    expect(src).not.toContain("NetworkFirst");
    const apiRule = src.indexOf("isNeverCachedPath(url.pathname)");
    const defaults = src.indexOf("...defaultCache");
    expect(apiRule).toBeGreaterThan(-1);
    expect(apiRule).toBeLessThan(defaults);
  });
});
