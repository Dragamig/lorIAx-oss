import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// server.ts (lancé par tsx en développement) importe purge.ts : aucun module de cette chaîne
// ne doit faire `import "server-only"`, qui lève hors d'un contexte Next.
describe("chaîne d'import du job de purge lancé par server.ts", () => {
  for (const file of ["purge.ts", "store.ts", "retention-settings.ts"]) {
    it(`${file} n'importe pas server-only`, () => {
      const source = readFileSync(path.resolve(__dirname, "..", file), "utf8");
      expect(source).not.toMatch(/import\s+["']server-only["']/);
    });
  }
});
