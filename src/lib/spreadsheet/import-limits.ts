/**
 * Bornes d'import d'un classeur côté client (ASVS 5.0 L2, item 40).
 *
 * `exceljs` décompresse et matérialise tout le classeur en mémoire : sans
 * borne, un fichier de quelques Mio zippés peut en occuper des centaines.
 * La taille est contrôlée AVANT le chargement, les dimensions juste après.
 */
export const XLSX_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const XLSX_IMPORT_MAX_ROWS = 5_000;
export const XLSX_IMPORT_MAX_COLS = 100;
export const XLSX_IMPORT_MAX_SHEETS = 20;
/** Au-delà de cette hauteur, une feuille est dite volumineuse : une seule est tolérée par classeur. */
export const XLSX_IMPORT_LARGE_SHEET_ROWS = 1_000;

export type ImportCheck = { ok: true } | { ok: false; error: string };

export function checkXlsxSize(bytes: number): ImportCheck {
  return bytes > XLSX_IMPORT_MAX_BYTES
    ? { ok: false, error: "Fichier trop volumineux (5 Mio maximum)" }
    : { ok: true };
}

export function checkWorkbookDimensions(
  sheets: ReadonlyArray<{ rowCount: number; columnCount: number }>,
): ImportCheck {
  if (sheets.length > XLSX_IMPORT_MAX_SHEETS) {
    return { ok: false, error: `Trop de feuilles (${XLSX_IMPORT_MAX_SHEETS} maximum)` };
  }
  if (sheets.some((s) => s.rowCount > XLSX_IMPORT_MAX_ROWS || s.columnCount > XLSX_IMPORT_MAX_COLS)) {
    return {
      ok: false,
      error: `Feuille trop grande (${XLSX_IMPORT_MAX_ROWS} lignes et ${XLSX_IMPORT_MAX_COLS} colonnes maximum)`,
    };
  }
  if (sheets.filter((s) => s.rowCount > XLSX_IMPORT_LARGE_SHEET_ROWS).length > 1) {
    return { ok: false, error: "Plusieurs feuilles volumineuses : n'en gardez qu'une" };
  }
  return { ok: true };
}
