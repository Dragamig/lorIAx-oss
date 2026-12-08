import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { escapeLike } from "../like-escape";

/** Fichiers dont la saisie utilisateur alimente un LIKE/ILIKE (ASVS 5.0 L2, item 39). */
const FILES = [
  "src/app/api/search/route.ts",
  "src/lib/ai/cinder/retrieval.ts",
  "src/lib/kb/kb.ts",
  "src/lib/crm/contacts.ts",
  "src/app/api/databases/[databaseId]/mentionable/route.ts",
];

describe("recherches LIKE", () => {
  it("escapeLike neutralise %, _ et \\", () => {
    expect(escapeLike("100%_a\\b")).toBe("100\\%\\_a\\\\b");
  });

  it.each(FILES)("%s : aucun motif %${...}% sans escapeLike", (file) => {
    const src = readFileSync(file, "utf8");
    const raw = src.match(/`%\$\{(?!escapeLike\()[^}]*\}%`/g) ?? [];
    expect(raw).toEqual([]);
  });
});
