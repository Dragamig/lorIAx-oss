import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { IntlMessageFormat } from "intl-messageformat";
// @ts-ignore module .mjs sans types
import { icuArgs } from "../../../scripts/icu-args.mjs";

const args = (s: string) => [...icuArgs(s)].sort();

describe("icuArgs", () => {
  it("prend les arguments simples", () => {
    expect(args("Bonjour {name}, {count} items")).toEqual(["count", "name"]);
  });

  it("ignore le texte des branches plural", () => {
    expect(
      args("{count, plural, =0 {Aucune chose} one {# chose} other {# choses}}"),
    ).toEqual(["count"]);
  });

  it("garde les arguments imbriqués dans une branche", () => {
    expect(
      args("{n, plural, one {{who} a # chose} other {Vous avez # choses}}"),
    ).toEqual(["n", "who"]);
  });

  it("gère select, number et date", () => {
    expect(
      args("{g, select, male {Il} other {Elle {name}}} {p, number, percent} {d, date, short}"),
    ).toEqual(["d", "g", "name", "p"]);
  });
});

describe("messages cinder.leave", () => {
  const load = (l: string) =>
    JSON.parse(readFileSync(path.join(__dirname, `../../../messages/${l}.json`), "utf8"));
  it.each(["fr", "en"])("se formate en %s", (locale) => {
    const leave = load(locale).cinder.leave;
    for (const key of ["impact", "impactAdmin"]) {
      expect(new IntlMessageFormat(leave[key], locale).format({ count: 0 })).toBeTruthy();
      expect(new IntlMessageFormat(leave[key], locale).format({ count: 3 })).toContain("3");
    }
  });
});
