import { resolveColumn } from "./column-resolve";
import { normalizeOptions } from "@/components/editor/extensions/database-block/options";
import type { CellValue, ColumnType } from "@/components/editor/extensions/database-block/types";

export interface ApiColumn {
  id: string;
  name: string;
  type: ColumnType | string;
  config: Record<string, unknown> | null;
}

/** Types écrivables via l'API v1 ; tout le reste est en lecture seule. */
export const WRITABLE_TYPES: readonly string[] = ["text", "number", "date", "select", "checkbox", "url", "email"];

export type CellsResult =
  | { ok: true; cells: Record<string, CellValue> }
  | { ok: false; error: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Rejette les jours de calendrier impossibles (2026-02-30) que Date.parse tolère. */
function isRealCalendarDay(value: string): boolean {
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function validateValue(col: ApiColumn, value: unknown): string | null {
  if (value === null) return null; // vider la cellule
  const label = `Colonne « ${col.name} » : `;
  // Options stockées en chaînes ou en objets { label, color } : on compare toujours aux libellés.
  const options = normalizeOptions(col.config?.options);
  switch (col.type) {
    case "text":
      return typeof value === "string" ? null : label + "texte attendu";
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? null : label + "nombre attendu";
    case "checkbox":
      return typeof value === "boolean" ? null : label + "booléen attendu";
    case "date": {
      if (typeof value !== "string" || !ISO_DATE.test(value) || Number.isNaN(Date.parse(value)) || !isRealCalendarDay(value)) {
        return label + "date ISO 8601 attendue";
      }
      return null;
    }
    case "url": {
      if (typeof value !== "string") return label + "URL attendue";
      try {
        const u = new URL(value);
        return u.protocol === "http:" || u.protocol === "https:" ? null : label + "URL http(s) attendue";
      } catch {
        return label + "URL invalide";
      }
    }
    case "email":
      return typeof value === "string" && EMAIL.test(value) ? null : label + "e-mail invalide";
    case "select": {
      if (col.config?.multiple === true) {
        if (!Array.isArray(value) || !value.every((v) => typeof v === "string" && options.includes(v))) {
          return label + `tableau de valeurs parmi : ${options.join(", ")}`;
        }
        return null;
      }
      return typeof value === "string" && options.includes(value) ? null : label + `valeur parmi : ${options.join(", ")}`;
    }
    default:
      return label + "colonne en lecture seule";
  }
}

/**
 * Valide et normalise des cellules en entrée (clés : id de colonne ou nom exact).
 * Renvoie les cellules indexées par id de colonne.
 */
export function validateApiCells(input: Record<string, unknown>, columns: ApiColumn[]): CellsResult {
  const cells: Record<string, CellValue> = {};
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(input)) {
    const resolved = resolveColumn(key, columns);
    if (!resolved.ok) {
      if (resolved.error) return { ok: false, error: resolved.error };
      unknown.push(key);
      continue;
    }
    const col = resolved.col;
    if (!WRITABLE_TYPES.includes(col.type)) {
      return { ok: false, error: `Colonne « ${col.name} » : colonne en lecture seule` };
    }
    const err = validateValue(col, value);
    if (err) return { ok: false, error: err };
    cells[col.id] = value as CellValue;
  }
  if (unknown.length) return { ok: false, error: `Colonne inconnue : ${unknown.join(", ")}` };
  return { ok: true, cells };
}

/** Sortie : cellules par id de colonne, et champs par nom de colonne. */
export function buildRowOutput(
  cells: Record<string, unknown> | null | undefined,
  columns: ApiColumn[],
): { cells: Record<string, unknown>; fields: Record<string, unknown> } {
  const src = cells ?? {};
  const outCells: Record<string, unknown> = {};
  // Sans prototype : un nom de colonne comme __proto__ reste une propriété propre.
  const fields: Record<string, unknown> = Object.create(null);
  for (const col of columns) {
    if (col.id in src) {
      outCells[col.id] = src[col.id];
      Object.defineProperty(fields, col.name, {
        value: src[col.id],
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return { cells: outCells, fields };
}
