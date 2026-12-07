import { describe, it, expect } from "vitest";
import { parseApiFilter, buildWhereFilter, applyFilterTree, MAX_FILTER_DEPTH } from "../filter-rows";

const cols = [
  { id: "c1", name: "Statut", type: "select" },
  { id: "c2", name: "Montant", type: "number" },
  { id: "c3", name: "Fait", type: "checkbox" },
];
const rows = [
  { id: "r1", cells: { c1: "a", c2: 10, c3: true } },
  { id: "r2", cells: { c1: "b", c2: 20, c3: false } },
  { id: "r3", cells: { c1: "a", c2: 30 } },
];
const ids = (r: { id: string }[]) => r.map((x) => x.id);
const cond = (columnId: string, operator: string, value = "") => ({ id: "x", columnId, operator, value });
const group = (conjunction: string, children: unknown[]) => ({ id: "g", type: "group", conjunction, children });
const run = (raw: unknown) => {
  const p = parseApiFilter(raw, cols);
  if (!p.ok) throw new Error(p.error);
  return ids(applyFilterTree(rows, p.tree, cols));
};

describe("filtre serveur", () => {
  it("égalité, colonne par nom ou id", () => {
    expect(run(group("and", [cond("Statut", "is", "a")]))).toEqual(["r1", "r3"]);
    expect(run(group("and", [cond("c2", "eq", "20")]))).toEqual(["r2"]);
  });
  it("ET et OU", () => {
    expect(run(group("and", [cond("c1", "is", "a"), cond("c2", "gt", "15")]))).toEqual(["r3"]);
    expect(run(group("or", [cond("c1", "is", "b"), cond("c2", "gt", "25")]))).toEqual(["r2", "r3"]);
  });
  it("groupes imbriqués", () => {
    expect(run(group("and", [cond("c1", "is", "a"), group("or", [cond("c2", "eq", "10"), cond("c2", "eq", "30")])]))).toEqual(["r1", "r3"]);
  });
  it("profondeur bornée", () => {
    let node: unknown = group("and", [cond("c1", "is", "a")]);
    for (let i = 0; i < MAX_FILTER_DEPTH; i++) node = group("and", [node]);
    expect(parseApiFilter(node, cols).ok).toBe(false);
  });
  it("colonne et opérateur inconnus refusés", () => {
    const r = parseApiFilter(group("and", [cond("Nope", "is", "a")]), cols);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("Nope");
    expect(parseApiFilter(group("and", [cond("c1", "drop", "a")]), cols).ok).toBe(false);
  });
  it("racine non groupe refusée", () => {
    expect(parseApiFilter(cond("c1", "is", "a"), cols).ok).toBe(false);
  });
  it("where : égalité combinée en ET", () => {
    const p = buildWhereFilter({ Statut: "a", Montant: "30" }, cols);
    expect(p.ok && ids(applyFilterTree(rows, p.tree, cols))).toEqual(["r3"]);
    expect(buildWhereFilter({ Nope: "1" }, cols).ok).toBe(false);
  });
});

describe("durcissement (round 1)", () => {
  const dup = [
    { id: "d1", name: "Nom", type: "text" },
    { id: "d2", name: "Nom", type: "text" },
    { id: "ck", name: "Fait", type: "checkbox" },
  ];
  it("nom ambigu refusé dans filtre et where, id prioritaire", () => {
    const f = parseApiFilter(
      { type: "group", conjunction: "and", children: [{ columnId: "Nom", operator: "is", value: "a" }] },
      dup,
    );
    expect(f.ok ? null : f.error).toBe("Nom de colonne ambigu : Nom, utilisez l'id");
    const w = buildWhereFilter({ Nom: "a" }, dup);
    expect(w.ok ? null : w.error).toBe("Nom de colonne ambigu : Nom, utilisez l'id");
    expect(buildWhereFilter({ d2: "a" }, dup).ok).toBe(true);
  });
  it("plafond global de nœuds", () => {
    const group = (children: unknown[]) => ({ type: "group", conjunction: "and", children });
    const wide = group(Array.from({ length: 51 }, () => group([])));
    const r = parseApiFilter(wide, dup);
    expect(r.ok ? null : r.error).toContain("nœuds");
  });
  it("where checkbox : seulement true ou false", () => {
    expect(buildWhereFilter({ Fait: "true" }, dup).ok).toBe(true);
    expect(buildWhereFilter({ Fait: "false" }, dup).ok).toBe(true);
    const r = buildWhereFilter({ Fait: "oui" }, dup);
    expect(r.ok ? null : r.error).toContain("Fait");
  });
});
