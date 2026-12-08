import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FILES = [
  "src/lib/media/ingest.ts",
  "src/lib/media/versions.ts",
  "src/lib/media/multipart.ts",
  "src/app/api/mail/attachments/route.ts",
  "src/app/api/meeting-rooms/[id]/upload/route.ts",
  "src/app/api/user/avatar/route.ts",
  "src/app/api/setup/upload/route.ts",
];

describe("antivirus optionnel branché sur les voies d'upload (item 26, V5.4.3)", () => {
  for (const f of FILES) {
    it(`${f} appelle scanUpload`, () => {
      expect(readFileSync(join(process.cwd(), f), "utf8")).toContain("scanUpload(");
    });
  }
  it(".env.example documente CLAMD_HOST", () => {
    expect(readFileSync(join(process.cwd(), ".env.example"), "utf8")).toContain("CLAMD_HOST");
  });
});
