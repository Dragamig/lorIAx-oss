import { describe, it, expect } from "vitest";
import {
  sanitizeColumnConfig,
  findDuplicateName,
  reservedNameError,
} from "../api-column-config";

describe("sanitizeColumnConfig", () => {
  it("select : garde options et multiple, retire les clés inconnues et serveur", () => {
    const r = sanitizeColumnConfig("select", {
      options: ["A", "B"],
      multiple: true,
      inverseColumnId: "x",
      targetDatabaseId: "y",
      foo: 1,
    });
    expect(r).toEqual({ ok: true, config: { options: ["A", "B"], multiple: true } });
  });
  it("select : options en double, vides, trop longues, trop nombreuses ou mal typées refusées", () => {
    expect(sanitizeColumnConfig("select", { options: ["A", "A"] }).ok).toBe(false);
    expect(sanitizeColumnConfig("select", { options: ["  "] }).ok).toBe(false);
    expect(sanitizeColumnConfig("select", { options: ["x".repeat(101)] }).ok).toBe(false);
    expect(sanitizeColumnConfig("select", { options: Array.from({ length: 101 }, (_, i) => `o${i}`) }).ok).toBe(false);
    expect(sanitizeColumnConfig("select", { options: "A" }).ok).toBe(false);
    expect(sanitizeColumnConfig("select", { options: [1] }).ok).toBe(false);
    expect(sanitizeColumnConfig("select", { multiple: "oui" }).ok).toBe(false);
  });
  it("number : unit texte seulement", () => {
    expect(sanitizeColumnConfig("number", { unit: "€", x: 1 })).toEqual({ ok: true, config: { unit: "€" } });
    expect(sanitizeColumnConfig("number", { unit: 3 }).ok).toBe(false);
  });
  it("autres types : config vidée ; config non objet refusée", () => {
    expect(sanitizeColumnConfig("text", { options: ["A"] })).toEqual({ ok: true, config: {} });
    expect(sanitizeColumnConfig("text", undefined)).toEqual({ ok: true, config: {} });
    expect(sanitizeColumnConfig("text", [1]).ok).toBe(false);
  });
});

describe("noms", () => {
  it("doublons insensibles à la casse", () => {
    expect(findDuplicateName(["Statut", "statut "])).toBe("statut ");
    expect(findDuplicateName(["A", "B"])).toBeNull();
  });
  it("noms réservés", () => {
    expect(reservedNameError("__proto__")).toMatch(/réservé/);
    expect(reservedNameError("Constructor")).toMatch(/réservé/);
    expect(reservedNameError("Statut")).toBeNull();
  });
});

import { applyOptionFormat } from "../api-column-config";

describe("applyOptionFormat", () => {
  const existing = [{ label: "A", color: "red" }, { label: "B", color: "blue" }];
  it("garde les objets conservés, la couleur d'une option renommée, crée { label } pour une nouvelle", () => {
    const out = applyOptionFormat(existing, ["Z", "B", "N"], new Map([["A", "Z"]]));
    expect(out).toEqual([{ label: "Z", color: "red" }, { label: "B", color: "blue" }, { label: "N" }]);
  });
  it("sans objet existant : liste inchangée", () => {
    expect(applyOptionFormat(["A"], ["A", "C"], new Map())).toEqual(["A", "C"]);
    expect(applyOptionFormat(undefined, ["A"], new Map())).toEqual(["A"]);
  });
});
