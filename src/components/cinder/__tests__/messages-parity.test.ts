import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const LOCALES = ["br", "de", "en", "es", "fr", "ja", "zh"] as const;

function cinderOf(locale: string): Record<string, unknown> {
  const raw = JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
  return (raw.cinder ?? {}) as Record<string, unknown>;
}

/** Feuilles du namespace `cinder` : chemin pointé vers valeur. */
function leaves(node: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (node !== null && typeof node === "object" && !Array.isArray(node)) {
    for (const [k, v] of Object.entries(node)) leaves(v, prefix ? `${prefix}.${k}` : k, out);
  } else {
    out[prefix] = node;
  }
  return out;
}

const reference = leaves(cinderOf("fr"));

describe("parité des messages cinder.* sur les 7 locales", () => {
  it("fr.json porte des clés cinder", () => {
    expect(Object.keys(reference).length).toBeGreaterThan(0);
  });

  describe.each(LOCALES.filter((l) => l !== "fr"))("%s", (locale) => {
    const own = leaves(cinderOf(locale));
    it("mêmes clés que fr.json, dans les deux sens", () => {
      expect(Object.keys(reference).filter((k) => !(k in own)).sort(), "clés manquantes").toEqual([]);
      expect(Object.keys(own).filter((k) => !(k in reference)).sort(), "clés en trop").toEqual([]);
    });
  });

  describe.each(LOCALES)("%s : valeurs", (locale) => {
    const own = leaves(cinderOf(locale));
    it("aucune valeur vide, aucun tiret cadratin ni demi-cadratin", () => {
      for (const [k, v] of Object.entries(own)) {
        expect(typeof v, k).toBe("string");
        expect((v as string).trim(), k).not.toBe("");
        expect(v as string, k).not.toMatch(/[–—]/);
      }
    });
    it("name contient Cinder", () => {
      expect(own["name"]).toContain("Cinder");
    });
    it("mêmes variables que fr.json", () => {
      // Les branches ICU (one, other...) varient selon la langue : seules les variables comptent.
      const ph = (v: unknown) =>
        (String(v).replace(/(?:one|two|few|many|other|zero|=\d+)\s*\{[^}]*\}/g, "").match(/\{[^}]+\}/g) ?? []).map((x) => x.replace(/\s+/g, "")).sort();
      for (const k of Object.keys(reference)) expect(ph(own[k]), k).toEqual(ph(reference[k]));
    });
  });
});
