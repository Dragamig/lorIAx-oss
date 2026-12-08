import { resolveColumn } from "./column-resolve";
import {
  filterRows,
  isFilterGroup,
} from "@/components/editor/extensions/database-block/filter-tree";
import type {
  ColumnType,
  DbColumn,
  DbRow,
  FilterGroup,
  FilterNode,
  FilterOperator,
} from "@/components/editor/extensions/database-block/types";

// L'évaluateur client (filter-tree.ts) est pur : réutilisé tel quel. Ce module
// ajoute la validation d'une entrée non fiable (bornes, résolution des colonnes).

export const MAX_FILTER_DEPTH = 4;
export const MAX_FILTER_CONDITIONS = 20;
export const MAX_FILTER_NODES = 50;

const OPERATORS: ReadonlySet<string> = new Set<FilterOperator>([
  "contains", "not_contains", "is", "is_not", "is_empty", "is_not_empty",
  "eq", "neq", "lt", "gt", "lte", "gte", "is_checked", "is_not_checked",
  "is_before", "is_after", "is_on_or_before", "is_on_or_after",
  "is_today", "is_this_week", "is_this_month", "is_this_year",
  "is_within_days", "is_this_quarter",
]);

export type ParsedFilter = { ok: true; tree: FilterGroup } | { ok: false; error: string };

/** Valide un filtre brut (colonne par id ou nom) et le normalise (colonnes en id). */
export function parseApiFilter(raw: unknown, columns: Pick<DbColumn, "id" | "name">[]): ParsedFilter {
  let conditions = 0;
  let nodes = 0;
  let counter = 0;

  const walk = (node: unknown, depth: number): FilterNode | string => {
    if (depth > MAX_FILTER_DEPTH) return `Filtre trop profond (maximum ${MAX_FILTER_DEPTH} niveaux)`;
    if (!node || typeof node !== "object" || Array.isArray(node)) return "Filtre invalide";
    nodes += 1;
    if (nodes > MAX_FILTER_NODES) return `Filtre trop gros (maximum ${MAX_FILTER_NODES} nœuds)`;
    const n = node as Record<string, unknown>;
    if (n.type === "group") {
      if (n.conjunction !== "and" && n.conjunction !== "or") return "Conjonction invalide (and ou or)";
      if (!Array.isArray(n.children)) return "Filtre invalide : children attendu";
      const children: FilterNode[] = [];
      for (const c of n.children) {
        const r = walk(c, depth + 1);
        if (typeof r === "string") return r;
        children.push(r);
      }
      return { id: `g${counter++}`, type: "group", conjunction: n.conjunction, children };
    }
    conditions += 1;
    if (conditions > MAX_FILTER_CONDITIONS) return `Trop de conditions (maximum ${MAX_FILTER_CONDITIONS})`;
    if (typeof n.columnId !== "string") return "Condition invalide : columnId attendu";
    const resolved = resolveColumn(n.columnId, columns);
    if (!resolved.ok) return resolved.error ?? `Colonne inconnue dans le filtre : ${n.columnId}`;
    const col = resolved.col;
    if (typeof n.operator !== "string" || !OPERATORS.has(n.operator)) {
      return `Opérateur inconnu : ${String(n.operator)}`;
    }
    const value = n.value === undefined || n.value === null ? "" : n.value;
    if (typeof value !== "string") return "Condition invalide : value doit être une chaîne";
    return { id: `c${counter++}`, columnId: col.id, operator: n.operator as FilterOperator, value };
  };

  const root = walk(raw, 1);
  if (typeof root === "string") return { ok: false, error: root };
  if (!isFilterGroup(root)) return { ok: false, error: "Le filtre racine doit être un groupe" };
  return { ok: true, tree: root };
}

/** Raccourci where[Nom]=valeur : égalité simple, combinée en ET. */
export function buildWhereFilter(
  where: Record<string, string>,
  columns: { id: string; name: string; type: string }[],
): ParsedFilter {
  const children: FilterNode[] = [];
  let i = 0;
  for (const [key, value] of Object.entries(where)) {
    const resolved = resolveColumn(key, columns);
    if (!resolved.ok) return { ok: false, error: resolved.error ?? `Colonne inconnue dans where : ${key}` };
    const col = resolved.col;
    if (col.type === "checkbox" && value !== "true" && value !== "false") {
      return { ok: false, error: `Colonne « ${col.name} » : true ou false attendu` };
    }
    const operator: FilterOperator = col.type === "number" ? "eq" : col.type === "checkbox" ? "is_checked" : "is";
    const op: FilterOperator =
      col.type === "checkbox" && value === "false" ? "is_not_checked" : operator;
    children.push({ id: `w${i++}`, columnId: col.id, operator: op, value });
  }
  if (children.length > MAX_FILTER_CONDITIONS) {
    return { ok: false, error: `Trop de conditions (maximum ${MAX_FILTER_CONDITIONS})` };
  }
  return { ok: true, tree: { id: "root", type: "group", conjunction: "and", children } };
}

/** Applique un arbre déjà validé à des lignes (module pur, en mémoire). */
export function applyFilterTree<T extends { cells: unknown }>(
  rows: T[],
  tree: FilterGroup,
  columns: { id: string; type: string }[],
): T[] {
  const cols = columns.map((c) => ({ ...c, type: c.type as ColumnType })) as unknown as DbColumn[];
  return filterRows(rows as unknown as DbRow[], tree, cols) as unknown as T[];
}
