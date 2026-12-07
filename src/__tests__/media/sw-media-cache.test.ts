import { describe, it, expect } from "vitest";
import { isNeverCachedPath } from "@/lib/offline/sw-policy";

// sw.ts ne s'importe pas hors navigateur : la règle « jamais de cache » vit dans sw-policy.ts,
// appliquée par sw.ts avant defaultCache (voir lib/offline/sw-policy.test.ts).
describe("service worker : médias jamais mis en cache", () => {
  it.each([
    "/api/media/abc",
    "/api/attachments/k/f.png",
    "/api/attachments/signed",
    "/api/public/tok/media/x.png",
  ])("%s est en NetworkOnly", (p) => {
    expect(isNeverCachedPath(p)).toBe(true);
  });
});
