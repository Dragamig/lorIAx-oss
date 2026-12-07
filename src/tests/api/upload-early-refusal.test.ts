import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROUTES = [
  "admin/images", "attachments", "mail/attachments", "media", "media/[id]/retouch",
  "media/[id]/versions", "meeting-rooms/[id]/upload", "setup/upload", "studio/images",
  "user/avatar", "video/upload", "voice-notes/[id]/audio",
];

/** Routes v1 : refus local de l'absence de Content-Length (format d'erreur apiError). */
const V1_ROUTES = ["v1/media", "v1/media/[id]/versions"];

describe("refus précoce des téléversements (item 26, V5.2.1)", () => {
  for (const r of ROUTES) {
    // Route absente de l'edition publique (video/upload) : test ignore.
    it.skipIf(!existsSync(join(process.cwd(), "src/app/api", r, "route.ts")))(`${r} appelle rejectOversizedBody avant formData()`, () => {
      const src = readFileSync(join(process.cwd(), "src/app/api", r, "route.ts"), "utf8");
      const guard = src.indexOf("rejectOversizedBody(");
      const form = src.indexOf("formData()");
      expect(guard).toBeGreaterThan(-1);
      expect(form).toBeGreaterThan(guard);
    });
  }
});

describe("refus précoce sans Content-Length (relecture thème 1, constat A4)", () => {
  for (const r of V1_ROUTES) {
    it(`${r} refuse l'absence de Content-Length avant formData()`, () => {
      const src = readFileSync(join(process.cwd(), "src/app/api", r, "route.ts"), "utf8");
      const guard = src.indexOf('headers.get("content-length")');
      expect(guard).toBeGreaterThan(-1);
      expect(src.indexOf("request.formData()")).toBeGreaterThan(guard);
      expect(src).toMatch(/!request\.headers\.get\("content-length"\)/);
    });
  }
  it("voice-notes audio n'utilise plus exceedsDeclaredSize (qui laissait passer l'absence d'en-tête)", () => {
    const src = readFileSync(join(process.cwd(), "src/app/api/voice-notes/[id]/audio/route.ts"), "utf8");
    expect(src).not.toContain("exceedsDeclaredSize(");
  });
});
