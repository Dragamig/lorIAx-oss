import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROUTES = [
  "admin/images", "attachments", "media", "meeting-rooms/[id]/upload", "studio/images",
  "user/avatar", "video/upload", "search", "data-proxy",
];

describe("débit par utilisateur sur upload, recherche et proxy (item 26, V2.4.1)", () => {
  for (const r of ROUTES) {
    // Route absente de l'edition publique (video/upload) : test ignore.
    it.skipIf(!existsSync(join(process.cwd(), "src/app/api", r, "route.ts")))(`${r} appelle limitUserRoute`, () => {
      const src = readFileSync(join(process.cwd(), "src/app/api", r, "route.ts"), "utf8");
      expect(src).toContain("limitUserRoute(");
    });
  }
});
