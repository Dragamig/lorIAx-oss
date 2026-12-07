import { describe, it, expect } from "vitest";
import { validateApiCells, buildRowOutput, type ApiColumn } from "../api-cells";

const cols: ApiColumn[] = [
  { id: "c1", name: "Titre", type: "text", config: {} },
  { id: "c2", name: "Statut", type: "select", config: { options: ["a", "b"] } },
  { id: "c3", name: "Tags", type: "select", config: { options: ["x", "y"], multiple: true } },
  { id: "c4", name: "Montant", type: "number", config: {} },
  { id: "c5", name: "Date", type: "date", config: {} },
  { id: "c6", name: "Fait", type: "checkbox", config: {} },
  { id: "c7", name: "Site", type: "url", config: {} },
  { id: "c8", name: "Mail", type: "email", config: {} },
  { id: "c9", name: "Total", type: "formula", config: {} },
  { id: "c10", name: "Pièces", type: "attachment", config: {} },
];
const err = (input: Record<string, unknown>) => {
  const r = validateApiCells(input, cols);
  return r.ok ? null : r.error;
};

describe("validateApiCells", () => {
  it("accepte clé par nom et par id, sortie par id", () => {
    const r = validateApiCells({ Titre: "t", c4: 3 }, cols);
    expect(r).toEqual({ ok: true, cells: { c1: "t", c4: 3 } });
  });
  it("select hors options refusé", () => {
    expect(err({ Statut: "z" })).toContain("Statut");
    expect(err({ Statut: "a" })).toBeNull();
  });
  it("select dont les options sont des objets { label, color } : compare aux libellés", () => {
    const objCols: ApiColumn[] = [
      { id: "s1", name: "Etat", type: "select", config: { options: [{ label: "Ouvert", color: "red" }, { label: "Clos", color: "blue" }] } },
      { id: "s2", name: "Multi", type: "select", config: { multiple: true, options: [{ label: "x" }, "y"] } },
    ];
    expect(validateApiCells({ Etat: "Ouvert" }, objCols)).toEqual({ ok: true, cells: { s1: "Ouvert" } });
    const bad = validateApiCells({ Etat: "Autre" }, objCols);
    expect(bad.ok ? "" : bad.error).toContain("Ouvert, Clos");
    expect(bad.ok ? "" : bad.error).not.toContain("[object");
    expect(validateApiCells({ Multi: ["x", "y"] }, objCols).ok).toBe(true);
    expect(validateApiCells({ Multi: ["z"] }, objCols).ok).toBe(false);
  });
  it("select multiple", () => {
    expect(err({ Tags: ["x", "y"] })).toBeNull();
    expect(err({ Tags: ["x", "z"] })).toContain("Tags");
    expect(err({ Tags: "x" })).toContain("Tags");
  });
  it("number", () => {
    expect(err({ Montant: "3" })).toContain("Montant");
    expect(err({ Montant: Infinity })).toContain("Montant");
  });
  it("date ISO", () => {
    expect(err({ Date: "2026-12-04" })).toBeNull();
    expect(err({ Date: "2026-12-04T10:00:00Z" })).toBeNull();
    expect(err({ Date: "demain" })).toContain("Date");
    expect(err({ Date: "2026-13-45" })).toContain("Date");
  });
  it("checkbox, url, email", () => {
    expect(err({ Fait: "oui" })).toContain("Fait");
    expect(err({ Fait: true })).toBeNull();
    expect(err({ Site: "javascript:alert(1)" })).toContain("Site");
    expect(err({ Site: "https://a.fr" })).toBeNull();
    expect(err({ Mail: "nope" })).toContain("Mail");
    expect(err({ Mail: "a@b.fr" })).toBeNull();
  });
  it("null vide la cellule", () => {
    expect(err({ Montant: null })).toBeNull();
  });
  it("colonne lecture seule refusée avec son nom", () => {
    expect(err({ Total: 1 })).toContain("Total");
    expect(err({ c10: [] })).toContain("Pièces");
  });
  it("clé inconnue listée", () => {
    expect(err({ Nope: 1, Autre: 2 })).toContain("Nope, Autre");
  });
});

describe("buildRowOutput", () => {
  it("indexe par id et par nom", () => {
    expect(buildRowOutput({ c1: "t", zz: 1 }, cols)).toEqual({ cells: { c1: "t" }, fields: { Titre: "t" } });
  });
});

describe("durcissement (round 1)", () => {
  const dup: ApiColumn[] = [
    { id: "d1", name: "Nom", type: "text", config: {} },
    { id: "d2", name: "Nom", type: "text", config: {} },
    { id: "d3", name: "d1", type: "text", config: {} },
  ];
  it("nom ambigu refusé, id prioritaire sur nom", () => {
    const r = validateApiCells({ Nom: "x" }, dup);
    expect(r.ok ? null : r.error).toBe("Nom de colonne ambigu : Nom, utilisez l'id");
    expect(validateApiCells({ d1: "x" }, dup)).toEqual({ ok: true, cells: { d1: "x" } });
    expect(validateApiCells({ d2: "x" }, dup)).toEqual({ ok: true, cells: { d2: "x" } });
  });
  it("dates impossibles refusées", () => {
    expect(err({ Date: "2026-02-30" })).toContain("Date");
    expect(err({ Date: "2026-02-30T10:00:00Z" })).toContain("Date");
    expect(err({ Date: "2026-13-01" })).toContain("Date");
    expect(err({ Date: "2028-02-29" })).toBeNull();
    expect(err({ Date: "2027-02-29" })).toContain("Date");
  });
  it("colonne __proto__ stockée comme propriété propre, JSON ok", () => {
    const pc: ApiColumn[] = [{ id: "p1", name: "__proto__", type: "text", config: {} }];
    const out = buildRowOutput({ p1: "v" }, pc);
    expect(Object.keys(out.fields)).toEqual(["__proto__"]);
    expect(JSON.parse(JSON.stringify(out)).fields["__proto__"]).toBe("v");
    expect(Object.getPrototypeOf(out.fields)).toBeNull();
  });
});
