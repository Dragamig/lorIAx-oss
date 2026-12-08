import { describe, it, expect, vi } from "vitest";

vi.mock("next-auth/jwt", () => ({
  getToken: vi.fn(async () => ({ sub: "u1", sid: "s1" })),
}));
vi.mock("@/lib/meet/livekit-config", () => ({ getLiveKitUrlForCsp: vi.fn(async () => "") }));
vi.mock("next-intl/middleware", () => ({ default: () => () => undefined }));
vi.mock("@/i18n/routing", () => ({ routing: {} }));

import { NextRequest } from "next/server";
import proxy from "@/proxy";

const get = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`));
const ID = "123e4567-e89b-42d3-a456-426614174000";

describe("Cache-Control central du proxy (ASVS V14.3.2)", () => {
  for (const path of ["/api/spaces", "/api/documents/abc", "/api/v1/documents", "/api/health", "/api/auth/session", "/api/public/x", `/api/media/${ID}/signed`]) {
    it(`${path} : no-store`, async () => {
      expect((await get(path)).headers.get("Cache-Control")).toBe("no-store");
    });
  }
  for (const path of [
    `/api/media/${ID}`,
    `/api/media/${ID}/versions/3/content`,
    `/api/v1/media/${ID}/content`,
    `/api/public/tok-abc/media/${ID}`,
    "/api/user/avatar",
    "/api/images/proxy",
  ]) {
    it(`${path} : laissé à la route`, async () => {
      expect((await get(path)).headers.get("Cache-Control")).toBeNull();
    });
  }
  it("les routes qui servent un média par serveMediaObject sont toutes en liste blanche", async () => {
    const { readFileSync, globSync } = await import("node:fs");
    const files = globSync("src/app/api/**/route.ts").filter((f) => readFileSync(f, "utf8").includes("serveMediaObject("));
    expect(files.length).toBeGreaterThan(0);
    const { selfCachesApiPath } = await import("@/lib/security/cache-policy");
    for (const f of files) {
      const path = f
        .replace(/^src\/app/, "")
        .replace(/\/route\.ts$/, "")
        .replace(/\[\.\.\.[^\]]+\]/g, "a/b")
        .replace(/\[(token)\]/g, "tok")
        .replace(/\[[^\]]+\]/g, ID);
      expect(selfCachesApiPath(path), `${f} (${path})`).toBe(true);
    }
  });
  it("page authentifiée : private, no-store", async () => {
    expect((await get("/fr/s/espace")).headers.get("Cache-Control")).toBe("private, no-store");
  });
});
