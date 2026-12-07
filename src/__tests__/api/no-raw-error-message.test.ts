import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Garde ASVS V16.5.1 : ces routes ne renvoient jamais le message brut d'une exception.
const ROUTES = [
  "admin/licenses/metrics/route.ts",
  "admin/licenses/import/route.ts",
  "admin/licenses/revoke/route.ts",
  "databases/[databaseId]/sync/route.ts",
  "admin/image-providers/[id]/test/route.ts",
  "data-proxy/route.ts",
  "route-proxy/route.ts",
  "databases/ai-generate/route.ts",
  "databases/ai-formula/route.ts",
  "meeting-rooms/route.ts",
  "meeting-rooms/[id]/route.ts",
  "meeting-rooms/[id]/bookings/route.ts",
];

describe("routes API : pas de message d'exception brut dans la reponse", () => {
  for (const r of ROUTES) {
    // Routes absentes de l'edition publique (licences) : le test est ignore la ou le fichier n'existe pas.
    it.skipIf(!existsSync(join(__dirname, "../../app/api", r)))(r, () => {
      const src = readFileSync(join(__dirname, "../../app/api", r), "utf8");
      const withoutLogging = src
        .split("\n")
        .filter((l) => !/errorMessage:/.test(l))
        .join("\n");
      expect(withoutLogging).not.toMatch(/\b(err|error|e)\.message\b/);
      expect(src).toContain("safeErrorResponse");
    });
  }
});
