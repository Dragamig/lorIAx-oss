import { describe, expect, it } from "vitest";

import { planFolders } from "./folder-plan";
import type { ZipPlanEntry } from "./inspect-zip";

function entry(path: string, size = 1): ZipPlanEntry {
  const parts = path.split("/");
  const name = parts.pop()!;
  return { path, name, dirPath: parts, size };
}

describe("planFolders", () => {
  it("liste les dossiers parent d'abord, sans doublon", () => {
    const r = planFolders([entry("a/b/c.png"), entry("a/d.png"), entry("x.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.folders).toEqual([["a"], ["a", "b"]]);
    expect(r.flattenedDepth).toBe(0);
  });

  it("remonte la profondeur 9 à 8 avec flattenedDepth > 0", () => {
    const deep = Array.from({ length: 10 }, (_, i) => `d${i}`).join("/");
    const r = planFolders([entry(`${deep}/f.png`), entry("x.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.entries[0].dirPath).toHaveLength(8);
    expect(r.folders.at(-1)).toHaveLength(8);
    expect(r.flattenedDepth).toBe(2);
  });

  it("plus de 100 dossiers renvoie too_many_folders", () => {
    const entries = Array.from({ length: 101 }, (_, i) => entry(`d${i}/f.png`));
    expect(planFolders(entries)).toMatchObject({ ok: false, reason: "too_many_folders", folders: 101 });
    expect(planFolders(entries.slice(0, 100)).ok).toBe(true);
  });

  it("collisions de noms insensibles à la casse : a.png et A (2).png", () => {
    const r = planFolders([entry("a.png"), entry("A.png"), entry("a.PNG")]);
    if (!r.ok) throw new Error("refus");
    expect(r.entries.map((e) => e.name)).toEqual(["a.png", "A (2).png", "a (3).PNG"]);
  });

  it("même nom dans deux dossiers différents : pas de collision", () => {
    const r = planFolders([entry("x/a.png"), entry("y/a.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.entries.map((e) => e.name)).toEqual(["a.png", "a.png"]);
  });

  it("nom de dossier assaini et tronqué à 200", () => {
    const long = "é".repeat(300);
    const r = planFolders([entry(`bad<name>/${long}/f.png`), entry("x.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.entries[0].dirPath[0]).toBe("bad_name_");
    expect(r.entries[0].dirPath[1]).toHaveLength(200);
  });

  it("deux dossiers frères qui ne diffèrent que par la casse sont distingués", () => {
    const r = planFolders([entry("Doc/a.png"), entry("doc/b.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.folders).toEqual([["Doc"], ["doc (2)"]]);
    expect(r.entries.map((e) => e.dirPath)).toEqual([["Doc"], ["doc (2)"]]);
  });
});

describe("planFolders : noms longs", () => {
  it("garde l'extension et reste sous 255 caractères avec le suffixe", () => {
    const long = `${"a".repeat(300)}.png`;
    const r = planFolders([entry(`d1/${long}`), entry(`d1/${long}`)]);
    if (!r.ok) throw new Error("refus");
    const [n1, n2] = r.entries.map((e) => e.name);
    expect(n1).toHaveLength(255);
    expect(n1.endsWith(".png")).toBe(true);
    expect(n2).toHaveLength(255);
    expect(n2.endsWith(" (2).png")).toBe(true);
    expect(n1).not.toBe(n2);
  });
});

describe("planFolders : dossier racine unique", () => {
  it("retire le niveau racine commun et expose son nom", () => {
    const r = planFolders([entry("Photos/a.png"), entry("Photos/sub/b.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.rootName).toBe("Photos");
    expect(r.folders).toEqual([["sub"]]);
    expect(r.entries.map((e) => e.dirPath)).toEqual([[], ["sub"]]);
  });

  it("conserve la hiérarchie si la racine n'est pas commune à tous", () => {
    const r = planFolders([entry("Photos/a.png"), entry("b.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.rootName).toBeUndefined();
    expect(r.folders).toEqual([["Photos"]]);
  });

  it("conserve la hiérarchie avec deux racines", () => {
    const r = planFolders([entry("A/a.png"), entry("B/b.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.rootName).toBeUndefined();
    expect(r.folders).toEqual([["A"], ["B"]]);
  });

  it("assainit le nom de la racine retirée", () => {
    const r = planFolders([entry("bad<name>/a.png")]);
    if (!r.ok) throw new Error("refus");
    expect(r.rootName).toBe("bad_name_");
    expect(r.entries[0].dirPath).toEqual([]);
  });
});
