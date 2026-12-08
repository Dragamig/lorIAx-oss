import { describe, expect, it } from "vitest";
import { checkWorkbookDimensions, checkXlsxSize } from "../import-limits";

describe("bornes d'import xlsx", () => {
  it("refuse un fichier de 50 Mio, accepte 1 Mio", () => {
    expect(checkXlsxSize(50 * 1024 * 1024).ok).toBe(false);
    expect(checkXlsxSize(1024 * 1024).ok).toBe(true);
  });

  it("refuse trop de lignes, de colonnes ou de feuilles", () => {
    expect(checkWorkbookDimensions([{ rowCount: 5_001, columnCount: 3 }]).ok).toBe(false);
    expect(checkWorkbookDimensions([{ rowCount: 10, columnCount: 101 }]).ok).toBe(false);
    expect(checkWorkbookDimensions(Array.from({ length: 21 }, () => ({ rowCount: 1, columnCount: 1 }))).ok).toBe(false);
  });

  it("refuse plus d'une feuille volumineuse, accepte une seule", () => {
    const big = { rowCount: 2_000, columnCount: 5 };
    expect(checkWorkbookDimensions([big, big]).ok).toBe(false);
    expect(checkWorkbookDimensions([big, { rowCount: 5, columnCount: 2 }]).ok).toBe(true);
  });
});
