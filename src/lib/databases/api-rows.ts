import { db } from "@/lib/db";
import { userDatabaseColumns, userDatabaseRows } from "@/lib/db/schema";
import { asc, eq, sql } from "drizzle-orm";
import { applySortAndFilter } from "@/components/editor/extensions/database-block/filter-tree";
import type { DbColumn, DbRow, FilterGroup } from "@/components/editor/extensions/database-block/types";
import { resolveColumn } from "./column-resolve";
import { buildRowOutput, type ApiColumn } from "./api-cells";
import type { DbExecutor } from "./row-writes";
import { lockRelationPairs } from "./relation-sync";

/** Lignes chargées en mémoire pour filtrer et trier : au-delà, la requête est refusée (422). */
export const MAX_LOADED_ROWS = 10_000;
export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 500;
export const MAX_BATCH_ROWS = 100;

/** Types dont la valeur n'a pas d'ordre exploitable. */
const UNSORTABLE_TYPES = ["relation", "attachment", "image", "document_link", "person"];

export interface StoredRow {
  id: string;
  cells: Record<string, unknown>;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

export async function loadApiColumns(databaseId: string, executor: DbExecutor = db): Promise<ApiColumn[]> {
  const cols = await executor
    .select({
      id: userDatabaseColumns.id,
      name: userDatabaseColumns.name,
      type: userDatabaseColumns.type,
      config: userDatabaseColumns.config,
    })
    .from(userDatabaseColumns)
    .where(eq(userDatabaseColumns.databaseId, databaseId))
    .orderBy(asc(userDatabaseColumns.position), asc(userDatabaseColumns.createdAt));
  return cols as ApiColumn[];
}

/** Charge au plus MAX_LOADED_ROWS + 1 lignes (le surplus signale le dépassement). Ordre : position puis id. */
export async function loadRowsForQuery(databaseId: string): Promise<StoredRow[]> {
  const rows = await db
    .select({
      id: userDatabaseRows.id,
      cells: userDatabaseRows.cells,
      position: userDatabaseRows.position,
      createdAt: userDatabaseRows.createdAt,
      updatedAt: userDatabaseRows.updatedAt,
    })
    .from(userDatabaseRows)
    .where(eq(userDatabaseRows.databaseId, databaseId))
    .orderBy(asc(userDatabaseRows.position), asc(userDatabaseRows.id))
    .limit(MAX_LOADED_ROWS + 1);
  return rows.map((r) => ({ ...r, cells: (r.cells ?? {}) as Record<string, unknown> }));
}

export function presentRow(
  row: { id: string; cells: unknown; position: number; createdAt: Date; updatedAt: Date },
  columns: ApiColumn[],
) {
  const out = buildRowOutput(row.cells as Record<string, unknown> | null, columns);
  return {
    id: row.id,
    position: row.position,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    cells: out.cells,
    fields: out.fields,
  };
}

export type SortSpec = { columnId: string; direction: "asc" | "desc" };

/** `sort=colonne:asc|desc` (colonne par id ou nom ; le dernier « : » sépare la direction). */
export function parseSort(raw: string, columns: ApiColumn[]): { ok: true; sort: SortSpec } | { ok: false; error: string } {
  let key = raw;
  let direction: "asc" | "desc" = "asc";
  const i = raw.lastIndexOf(":");
  if (i >= 0) {
    const dir = raw.slice(i + 1).toLowerCase();
    if (dir === "asc" || dir === "desc") {
      direction = dir;
      key = raw.slice(0, i);
    } else if (columns.every((c) => c.id !== raw && c.name !== raw)) {
      return { ok: false, error: "Direction de tri invalide (asc ou desc)" };
    }
  }
  const resolved = resolveColumn(key, columns);
  if (!resolved.ok) return { ok: false, error: resolved.error ?? `Colonne de tri inconnue : ${key}` };
  if (UNSORTABLE_TYPES.includes(resolved.col.type)) {
    return { ok: false, error: `Colonne « ${resolved.col.name} » : tri impossible sur le type ${resolved.col.type}` };
  }
  return { ok: true, sort: { columnId: resolved.col.id, direction } };
}

/** Tri stable en mémoire ; sans tri, l'ordre d'entrée (position, id) est conservé. */
export function sortRows<T extends { cells: unknown }>(rows: T[], sort: SortSpec | null, columns: ApiColumn[]): T[] {
  if (!sort) return rows;
  const empty = { id: "root", type: "group", conjunction: "and", children: [] } as FilterGroup;
  return applySortAndFilter(
    rows as unknown as DbRow[],
    columns as unknown as DbColumn[],
    [{ columnId: sort.columnId, direction: sort.direction }],
    empty,
  ) as unknown as T[];
}

export function encodeCursor(rowId: string): string {
  return Buffer.from(JSON.stringify({ after: rowId }), "utf8").toString("base64url");
}

export function decodeCursor(raw: string): string | null {
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    return v && typeof v.after === "string" ? v.after : null;
  } catch {
    return null;
  }
}

/** Page suivant le curseur (id de la dernière ligne servie). `null` si le curseur ne désigne plus une ligne du résultat. */
export function paginate<T extends { id: string }>(
  rows: T[],
  limit: number,
  cursor: string | null,
): { page: T[]; nextCursor: string | null } | null {
  let start = 0;
  if (cursor) {
    const after = decodeCursor(cursor);
    const idx = after === null ? -1 : rows.findIndex((r) => r.id === after);
    if (idx < 0) return null;
    start = idx + 1;
  }
  const page = rows.slice(start, start + limit);
  const hasMore = start + limit < rows.length;
  return { page, nextCursor: hasMore && page.length > 0 ? encodeCursor(page[page.length - 1].id) : null };
}

/**
 * Transaction sous le verrou advisory de la base (même clé que les routes colonnes et
 * row-batch). Ordre unique, celui de row-writes : couples de relations (relpair) AVANT le
 * verrou de la base, sinon un POST API et une création interne peuvent s'interbloquer (40P01).
 * Les verrous sont réentrants : les helpers d'écriture rappelés dans la transaction ne
 * changent plus l'ordre. Colonnes lues et cellules validées dans la même transaction
 * que l'écriture, donc colonnes lues et cellules validées dans la même transaction que l'écriture,
 * donc un PATCH de colonne concurrent ne laisse pas passer une option retirée.
 */
export async function withDatabaseLock<T>(databaseId: string, fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await lockRelationPairs(tx, databaseId);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${databaseId}, 0))`);
    return fn(tx);
  });
}
