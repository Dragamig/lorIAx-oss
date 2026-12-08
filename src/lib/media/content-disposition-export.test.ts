import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildContentDisposition } from "./content-disposition";

describe("export de base : en-tête Content-Disposition", () => {
  it("neutralise guillemet et saut de ligne dans le nom", () => {
    const h = buildContentDisposition('a"b\r\nSet-Cookie: x.csv', false);
    expect(h).not.toMatch(/[\r\n]/);
    expect(h.match(/filename="([^"]*)"/)?.[1]).toBe("a_b__Set-Cookie: x.csv");
  });

  it("la route d'export n'interpole plus le nom dans l'en-tête", () => {
    const src = readFileSync("src/app/api/databases/[databaseId]/export/route.ts", "utf8");
    expect(src).not.toMatch(/filename="\$\{/);
    expect(src).toContain("buildContentDisposition(fileName, false)");
  });
});
