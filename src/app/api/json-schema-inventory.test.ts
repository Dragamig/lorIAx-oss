import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const API_DIR = join(__dirname);
const ROOT = join(__dirname, "..", "..", "..");

/**
 * Routes dont le schéma accepte volontairement des clés libres (`.passthrough()`),
 * parce que le contenu est légitimement libre. L'enveloppe reste stricte.
 * - user/profile : `themePreferences`, préférences d'apparence enrichies par le front.
 * - studio/design-templates : `content`, document de design (DesignDocument) à structure libre.
 */
export const EXCEPTIONS_PASSTHROUGH: string[] = [
  "src/app/api/user/profile/route.ts",
  "src/app/api/studio/design-templates/route.ts",
];

/**
 * Routes dont le corps entier est un `z.record(...)` libre : la validation fine
 * est déléguée à une couche en aval, ce qui doit rester déclaré et justifié.
 */
export const EXCEPTIONS_CORPS_LIBRE: Record<string, string> = {
  "src/app/api/designs/[id]/route.ts": "document de design à structure libre, borné à 5 Mo",
  "src/app/api/crm/deals/[rowId]/interactions/route.ts": "forme validée en zod strict par la couche métier CRM",
  "src/app/api/crm/deals/[rowId]/relance/route.ts": "forme validée en zod strict par la couche métier CRM",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (e === "route.ts") out.push(p);
  }
  return out;
}

/**
 * Un handler lit le corps et le valide : on compare le nombre de lectures
 * `request.json()` au nombre d'appels de schéma, pour qu'un seul `safeParse`
 * dans un fichier ne couvre pas une seconde lecture brute (DELETE, PATCH...).
 * `parseJson(` lit et valide lui-même : il n'est compté nulle part.
 */
function comptes(src: string): { lectures: number; schemas: number } {
  const brutes = (src.match(/\b(request|req)\.json\(\)/g) ?? []).length;
  const schemas = (src.match(/safeParse\(|(?<!JSON|Date)\.parse\(/g) ?? []).length;
  return { lectures: brutes, schemas };
}

function sansSchema(): string[] {
  return walk(API_DIR)
    .filter((f) => {
      const src = readFileSync(f, "utf8");
      const { lectures, schemas } = comptes(src);
      return lectures > schemas;
    })
    .map((f) => relative(ROOT, f))
    .sort();
}

function avecPassthrough(): string[] {
  return walk(API_DIR)
    .filter((f) => /\.passthrough\(\)/.test(readFileSync(f, "utf8")))
    .map((f) => relative(ROOT, f))
    .sort();
}

describe("inventaire des routes sans schéma de corps JSON", () => {
  it("aucune route ne lit un corps JSON sans schéma (parseJson ou zod)", () => {
    expect(sansSchema()).toEqual([]);
  });
  it("seules les exceptions nommées utilisent passthrough", () => {
    expect(avecPassthrough().filter((r) => !EXCEPTIONS_PASSTHROUGH.includes(r))).toEqual([]);
  });
  it("les corps entiers en z.record libre sont des exceptions nommées et justifiées", () => {
    for (const [route, raison] of Object.entries(EXCEPTIONS_CORPS_LIBRE)) {
      expect(raison.length, route).toBeGreaterThan(10);
      expect(readFileSync(join(ROOT, route), "utf8"), route).toMatch(/Schema = z\.record\(z\.string\(\)\.max\(/);
    }
  });
});
