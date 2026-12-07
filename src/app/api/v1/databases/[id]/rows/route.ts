import { NextResponse } from "next/server";
import { authenticateApiRequest, requireScope } from "@/lib/api/auth-api";
import { issueMessage } from "@/lib/databases/zod-issue";
import { apiSuccess, apiError } from "@/lib/api/response";
import { readJsonBody } from "@/lib/api/read-json-body";
import { requireApiDatabaseAccess } from "@/lib/databases/api-access";
import { validateApiCells } from "@/lib/databases/api-cells";
import { applyFilterTree, buildWhereFilter, parseApiFilter } from "@/lib/databases/filter-rows";
import {
  DEFAULT_LIMIT,
  MAX_BATCH_ROWS,
  MAX_LIMIT,
  MAX_LOADED_ROWS,
  loadApiColumns,
  loadRowsForQuery,
  paginate,
  parseSort,
  presentRow,
  sortRows,
  withDatabaseLock,
} from "@/lib/databases/api-rows";
import { createDatabaseRow } from "@/lib/databases/row-writes";
import { apiRowContext } from "@/lib/databases/row-request-context";
import { dispatchRowEvents } from "@/lib/automations/dispatch-row-events";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

const idSchema = z.string().uuid();
const rowInput = z
  .object({
    cells: z.record(z.string(), z.unknown()).optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine((r) => !(r.cells && r.fields), { message: "cells ou fields, pas les deux" });

/**
 * GET /api/v1/databases/{id}/rows
 * Query : filter (JSON FilterGroup), where[Colonne]=valeur, sort=colonne:asc|desc,
 * limit (défaut 100, max 500), cursor (opaque, meta.cursor de la page précédente).
 * Filtre et tri en mémoire (au plus 10 000 lignes chargées, sinon 422).
 */
export async function GET(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:read");
  if (scopeErr) return scopeErr;

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  const res = await requireApiDatabaseAccess(auth.user, id, "viewer");
  if ("error" in res) return res.error;

  const sp = new URL(request.url).searchParams;
  let limit = DEFAULT_LIMIT;
  if (sp.has("limit")) {
    const raw = sp.get("limit") ?? "";
    limit = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return apiError(`limit invalide (1 à ${MAX_LIMIT})`, 400);
    }
  }

  const columns = await loadApiColumns(id);

  const trees = [];
  if (sp.has("filter")) {
    let raw: unknown;
    try {
      raw = JSON.parse(sp.get("filter") ?? "");
    } catch {
      return apiError("Filtre JSON invalide", 400);
    }
    const parsed = parseApiFilter(raw, columns);
    if (!parsed.ok) return apiError(parsed.error, 400);
    trees.push(parsed.tree);
  }
  const where: Record<string, string> = {};
  for (const [k, v] of sp.entries()) {
    const m = /^where\[(.+)\]$/.exec(k);
    if (m) where[m[1]] = v;
  }
  if (Object.keys(where).length > 0) {
    const parsed = buildWhereFilter(where, columns);
    if (!parsed.ok) return apiError(parsed.error, 400);
    trees.push(parsed.tree);
  }
  let sort = null;
  if (sp.has("sort")) {
    const parsed = parseSort(sp.get("sort") ?? "", columns);
    if (!parsed.ok) return apiError(parsed.error, 400);
    sort = parsed.sort;
  }

  const loaded = await loadRowsForQuery(id);
  if (loaded.length > MAX_LOADED_ROWS) {
    return apiError(`Base trop volumineuse pour le filtrage et le tri (${MAX_LOADED_ROWS} lignes maximum)`, 422);
  }
  let rows = loaded;
  for (const tree of trees) rows = applyFilterTree(rows, tree, columns);
  rows = sortRows(rows, sort, columns);

  const result = paginate(rows, limit, sp.get("cursor"));
  if (!result) return apiError("Curseur expiré : relancer la pagination depuis le début", 400);
  return apiSuccess(
    result.page.map((r) => presentRow(r, columns)),
    { cursor: result.nextCursor, hasMore: result.nextCursor !== null, total: rows.length },
  );
}

/** POST /api/v1/databases/{id}/rows : une ligne {cells|fields} ou un tableau (100 max), tout ou rien. */
export async function POST(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);

  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const isBatch = Array.isArray(read.body);
  const items: unknown[] = isBatch ? (read.body as unknown[]) : [read.body];
  if (items.length === 0) return apiError("Tableau vide", 400);
  if (items.length > MAX_BATCH_ROWS) return apiError(`Trop de lignes (${MAX_BATCH_ROWS} maximum)`, 400);
  const shape: { index: number; error: string }[] = [];
  const inputs = items.map((it, index) => {
    const p = rowInput.safeParse(it);
    if (!p.success) shape.push({ index, error: issueMessage(p.error, "Ligne invalide") });
    return p.success ? (p.data.cells ?? p.data.fields ?? {}) : {};
  });
  if (shape.length > 0) return batchError(shape);

  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  const ctx = apiRowContext(auth.user);
  const outcome = await withDatabaseLock(id, async (tx) => {
    const columns = await loadApiColumns(id, tx);
    const errors: { index: number; error: string }[] = [];
    const validated = inputs.map((input, index) => {
      const v = validateApiCells(input, columns);
      if (!v.ok) errors.push({ index, error: v.error });
      return v.ok ? v.cells : {};
    });
    if (errors.length > 0) return { errors } as const;
    const created = [];
    for (const cells of validated) created.push(await createDatabaseRow(id, cells, tx, ctx));
    return { created, columns } as const;
  });
  if ("errors" in outcome && outcome.errors) return batchError(outcome.errors);

  const created = outcome.created ?? [];
  const columns = outcome.columns ?? [];
  for (const row of created) {
    dispatchRowEvents({ databaseId: id, rowId: row.id, before: null, after: row.cells as Record<string, unknown> });
  }
  const out = created.map((r) => presentRow(r, columns));
  return apiSuccess(isBatch ? out : out[0], isBatch ? { total: out.length } : undefined, 201);
}

function batchError(details: { index: number; error: string }[]) {
  const first = details[0];
  return NextResponse.json(
    { success: false, error: `Données invalides (ligne ${first.index} : ${first.error})`, details },
    { status: 400 },
  );
}
