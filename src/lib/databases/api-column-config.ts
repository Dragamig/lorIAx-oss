import { WRITABLE_TYPES } from "./api-cells";
import { optionLabel } from "@/components/editor/extensions/database-block/options";

export const MAX_SELECT_OPTIONS = 100;
export const MAX_OPTION_LENGTH = 100;
const MAX_UNIT_LENGTH = 50;
const RESERVED_NAMES = ["__proto__", "constructor", "prototype"];

export type ConfigResult = { ok: true; config: Record<string, unknown> } | { ok: false; error: string };

/**
 * Valide et nettoie la config d'une colonne reçue par l'API : seules les clés connues
 * du type sont gardées (inverseColumnId, targetDatabaseId et clés inconnues disparaissent).
 */
export function sanitizeColumnConfig(type: string, raw: unknown): ConfigResult {
  if (raw === undefined || raw === null) raw = {};
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Config de colonne invalide" };
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  if (type === "select") {
    if (src.options !== undefined) {
      const options = src.options;
      if (!Array.isArray(options)) return { ok: false, error: "Options : tableau de textes attendu" };
      if (options.length > MAX_SELECT_OPTIONS) {
        return { ok: false, error: `Options : ${MAX_SELECT_OPTIONS} au maximum` };
      }
      const seen = new Set<string>();
      for (const o of options) {
        if (typeof o !== "string" || o.trim() === "" || o.length > MAX_OPTION_LENGTH) {
          return { ok: false, error: `Options : textes non vides de ${MAX_OPTION_LENGTH} caractères au maximum` };
        }
        if (seen.has(o)) return { ok: false, error: `Option en double : ${o}` };
        seen.add(o);
      }
      out.options = options;
    }
    if (src.multiple !== undefined) {
      if (typeof src.multiple !== "boolean") return { ok: false, error: "multiple : booléen attendu" };
      out.multiple = src.multiple;
    }
  } else if (type === "number") {
    if (src.unit !== undefined) {
      if (typeof src.unit !== "string" || src.unit.length > MAX_UNIT_LENGTH) {
        return { ok: false, error: `unit : texte de ${MAX_UNIT_LENGTH} caractères au maximum` };
      }
      out.unit = src.unit;
    }
  }
  return { ok: true, config: out };
}

/** Clé de comparaison des noms de colonnes (insensible à la casse et aux espaces de bord). */
export function normalizeColumnName(name: string): string {
  return name.trim().toLowerCase();
}

/** Message d'erreur si le nom est réservé, sinon null. */
export function reservedNameError(name: string): string | null {
  return RESERVED_NAMES.includes(normalizeColumnName(name)) ? `Nom de colonne réservé : ${name}` : null;
}

/** Premier nom en double (insensible à la casse) dans une liste, sinon null. */
export function findDuplicateName(names: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const n of names) {
    const k = normalizeColumnName(n);
    if (seen.has(k)) return n;
    seen.add(k);
  }
  return null;
}

export function isWritableType(type: string): boolean {
  return WRITABLE_TYPES.includes(type);
}

const isObjectOption = (o: unknown): o is Record<string, unknown> => typeof o === "object" && o !== null;

/**
 * Réécrit une liste d'options reçue de l'API (chaînes) dans le format de stockage existant.
 * Si l'existant contient des objets { label, color } : une option conservée garde son objet,
 * une option renommée (`renamed` : ancien libellé -> nouveau) garde sa couleur, une option
 * nouvelle devient { label }. Sans objet existant, la liste est rendue telle quelle.
 */
export function applyOptionFormat(existingRaw: unknown, nextRaw: unknown, renamed: ReadonlyMap<string, string>): unknown {
  if (!Array.isArray(existingRaw) || !Array.isArray(nextRaw) || !existingRaw.some(isObjectOption)) return nextRaw;
  const byLabel = new Map<string, unknown>(existingRaw.map((o) => [optionLabel(o), o]));
  const sourceOf = new Map<string, string>([...renamed].map(([from, to]) => [to, from]));
  return nextRaw.map((o) => {
    if (isObjectOption(o)) return o;
    const label = optionLabel(o);
    const kept = byLabel.get(label);
    if (kept !== undefined) return isObjectOption(kept) ? kept : { label };
    const from = sourceOf.get(label);
    const old = from === undefined ? undefined : byLabel.get(from);
    return isObjectOption(old) ? { ...old, label } : { label };
  });
}
