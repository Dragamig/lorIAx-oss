import { describe, expect, it } from "vitest";
import fr from "../../../messages/fr.json";
import en from "../../../messages/en.json";
import de from "../../../messages/de.json";
import es from "../../../messages/es.json";
import br from "../../../messages/br.json";
import ja from "../../../messages/ja.json";
import zh from "../../../messages/zh.json";

type M = { admin: { ai: { pages: unknown } } };

const locales = { en, de, es, br, ja, zh } as unknown as Record<string, M>;

function flatten(o: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (v && typeof v === "object") Object.assign(out, flatten(v, `${prefix}${k}.`));
    else out[`${prefix}${k}`] = String(v);
  }
  return out;
}

const placeholders = (s: string) => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join(",");

describe("messages admin.ai.pages", () => {
  const ref = flatten((fr as unknown as M).admin.ai.pages);
  it("contient les clés du cadre de page", () => {
    for (const k of ["loading", "loadError", "retry", "retryHint", "discard", "discardHint", "discardNothing", "saved", "savedUndo", "undone", "instanceOnly"]) {
      expect(ref[k], k).toBeTruthy();
    }
  });
  it.each(Object.keys(locales))("%s : mêmes clés et placeholders que fr, aucun tiret cadratin", (loc) => {
    const got = flatten(locales[loc].admin.ai.pages);
    expect(Object.keys(got).sort()).toEqual(Object.keys(ref).sort());
    for (const [k, v] of Object.entries(got)) {
      expect(v.trim(), `${loc}:${k}`).not.toBe("");
      expect(placeholders(v), `${loc}:${k}`).toBe(placeholders(ref[k]));
      expect(v, `${loc}:${k}`).not.toMatch(/[–—]/);
    }
  });
});

describe("messages admin.ai.pages : pages éclatées des fournisseurs", () => {
  const ref = flatten((fr as unknown as M).admin.ai.pages);
  it("contient les titres et états des pages Fournisseurs, Modèles par usage et Recherche", () => {
    for (const k of ["providers.loadError", "usage.title", "usage.noProviders", "usage.noProvidersAction", "usage.assignmentsLoadError", "search.title"]) {
      expect(ref[k], k).toBeTruthy();
    }
  });
});
