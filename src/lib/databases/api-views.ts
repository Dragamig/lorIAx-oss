/**
 * Vues exposées par l'API publique : seulement les vues partagées de type grid (« table ») ou kanban.
 * Les vues personnelles, publiques ou d'autres types ne sont jamais renvoyées.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { userDatabaseViews } from "@/lib/db/schema";
import { resolveColumn } from "./column-resolve";
import type { DbExecutor } from "./row-writes";
import type { ViewRow } from "./view-access";

export const API_VIEW_TYPES = ["table", "kanban"] as const;
export type ApiViewType = (typeof API_VIEW_TYPES)[number];

const STORED_BY_API: Record<ApiViewType, "grid" | "kanban"> = { table: "grid", kanban: "kanban" };
export const STORED_API_VIEW_TYPES = ["grid", "kanban"] as const;

export const toStoredViewType = (t: ApiViewType) => STORED_BY_API[t];
export const toApiViewType = (stored: string): ApiViewType => (stored === "kanban" ? "kanban" : "table");

/** Condition d'exposition : vues partagées de type grid ou kanban de la base. */
export function apiViewsCondition(databaseId: string) {
  return and(
    eq(userDatabaseViews.databaseId, databaseId),
    eq(userDatabaseViews.scope, "shared"),
    eq(userDatabaseViews.isPublic, false),
    inArray(userDatabaseViews.type, [...STORED_API_VIEW_TYPES]),
  );
}

export async function getApiView(executor: DbExecutor, databaseId: string, viewId: string): Promise<ViewRow | null> {
  const [row] = await executor
    .select()
    .from(userDatabaseViews)
    .where(and(apiViewsCondition(databaseId), eq(userDatabaseViews.id, viewId)))
    .limit(1);
  return row ?? null;
}

export function presentView(v: ViewRow) {
  const config = (v.config as Record<string, unknown> | null) ?? {};
  return {
    id: v.id,
    name: v.name,
    type: toApiViewType(v.type),
    groupByColumnId: typeof config.groupByColumnId === "string" ? config.groupByColumnId : null,
    config,
    isDefault: v.isDefault,
    position: v.position,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

/** Résout `groupByColumnId` (id ou nom exact) vers l'id d'une colonne select de la base. */
export function resolveGroupByColumn(
  key: string,
  columns: readonly { id: string; name: string; type: string }[],
): { ok: true; id: string } | { ok: false; error: string } {
  const r = resolveColumn(key, columns);
  if (!r.ok) return { ok: false, error: r.error ?? `Colonne introuvable : ${key}` };
  if (r.col.type !== "select") {
    return { ok: false, error: `groupByColumnId : la colonne « ${r.col.name} » n'est pas de type select` };
  }
  return { ok: true, id: r.col.id };
}

/** Retire `groupByColumnId` des vues qui regroupent par cette colonne (supprimée ou plus de type select). */
export async function clearGroupByForColumn(executor: DbExecutor, databaseId: string, columnId: string): Promise<void> {
  await executor.execute(sql`
    UPDATE ${userDatabaseViews}
    SET config = config - 'groupByColumnId'
    WHERE ${userDatabaseViews.databaseId} = ${databaseId}
      AND config->>'groupByColumnId' = ${columnId}
  `);
}
