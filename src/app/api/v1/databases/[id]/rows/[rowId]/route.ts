import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { userDatabaseRows } from "@/lib/db/schema";
import { authenticateApiRequest, requireScope, type ApiUser } from "@/lib/api/auth-api";
import { issueMessage } from "@/lib/databases/zod-issue";
import { apiSuccess, apiError } from "@/lib/api/response";
import { readJsonBody } from "@/lib/api/read-json-body";
import { requireApiDatabaseAccess } from "@/lib/databases/api-access";
import { validateApiCells, type ApiColumn } from "@/lib/databases/api-cells";
import { loadApiColumns, presentRow, withDatabaseLock } from "@/lib/databases/api-rows";
import { mergeDatabaseRowCells } from "@/lib/databases/row-writes";
import { apiRowContext } from "@/lib/databases/row-request-context";
import { deleteDatabaseRows, RowBatchError } from "@/lib/databases/row-batch";
import { dispatchRowEvents } from "@/lib/automations/dispatch-row-events";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string; rowId: string }> };

const uuid = z.string().uuid();
const patchSchema = z
  .object({
    cells: z.record(z.string(), z.unknown()).optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine((r) => !(r.cells && r.fields), { message: "cells ou fields, pas les deux" });

type PatchOutcome =
  | { error: Response }
  | { error?: undefined; updated: { id: string; cells: unknown; position: number; createdAt: Date; updatedAt: Date }; columns: ApiColumn[]; before: Record<string, unknown> };

const NOT_FOUND_DB = "Base de données introuvable";
const NOT_FOUND_ROW = "Ligne introuvable";

type Guard = { error: Response } | { user: ApiUser; id: string; rowId: string };

async function guard(request: Request, params: Ctx["params"], scope: "databases:read" | "databases:write"): Promise<Guard> {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return { error: auth.error };
  const scopeErr = requireScope(auth.user, scope);
  if (scopeErr) return { error: scopeErr };
  const { id, rowId } = await params;
  if (!uuid.safeParse(id).success) return { error: apiError(NOT_FOUND_DB, 404) };
  if (!uuid.safeParse(rowId).success) return { error: apiError(NOT_FOUND_ROW, 404) };
  return { user: auth.user, id, rowId };
}

/** GET /api/v1/databases/{id}/rows/{rowId} */
export async function GET(request: Request, { params }: Ctx) {
  const g = await guard(request, params, "databases:read");
  if ("error" in g) return g.error;
  const res = await requireApiDatabaseAccess(g.user, g.id, "viewer");
  if ("error" in res) return res.error;
  const [row] = await db
    .select()
    .from(userDatabaseRows)
    .where(and(eq(userDatabaseRows.id, g.rowId), eq(userDatabaseRows.databaseId, g.id)))
    .limit(1);
  if (!row) return apiError(NOT_FOUND_ROW, 404);
  return apiSuccess(presentRow(row, await loadApiColumns(g.id)));
}

/** PATCH : fusion partielle des cellules {cells|fields} ; null vide une cellule. */
export async function PATCH(request: Request, { params }: Ctx) {
  const g = await guard(request, params, "databases:write");
  if ("error" in g) return g.error;
  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = patchSchema.safeParse(read.body);
  if (!parsed.success) return apiError(issueMessage(parsed.error, "Données invalides"), 400);
  const input = parsed.data.cells ?? parsed.data.fields;
  if (!input) return apiError("cells ou fields requis", 400);

  const res = await requireApiDatabaseAccess(g.user, g.id, "editor");
  if ("error" in res) return res.error;

  const ctx = apiRowContext(g.user);
  const outcome = await withDatabaseLock<PatchOutcome>(g.id, async (tx) => {
    const columns = await loadApiColumns(g.id, tx);
    const v = validateApiCells(input, columns);
    if (!v.ok) return { error: apiError(v.error, 400) };
    const [stored] = await tx
      .select({ cells: userDatabaseRows.cells })
      .from(userDatabaseRows)
      .where(and(eq(userDatabaseRows.id, g.rowId), eq(userDatabaseRows.databaseId, g.id)))
      .limit(1);
    if (!stored) return { error: apiError(NOT_FOUND_ROW, 404) };
    const updated = await mergeDatabaseRowCells(g.id, g.rowId, v.cells, {}, tx, ctx);
    if (!updated) return { error: apiError(NOT_FOUND_ROW, 404) };
    return { updated, columns, before: (stored.cells ?? {}) as Record<string, unknown> };
  });
  if (outcome.error) return outcome.error;

  dispatchRowEvents({
    databaseId: g.id,
    rowId: g.rowId,
    before: outcome.before,
    after: outcome.updated.cells as Record<string, unknown>,
  });
  return apiSuccess(presentRow(outcome.updated, outcome.columns));
}

/** DELETE : supprime la ligne (historique et nettoyage des relations comme la route interne). */
export async function DELETE(request: Request, { params }: Ctx) {
  const g = await guard(request, params, "databases:write");
  if ("error" in g) return g.error;
  const res = await requireApiDatabaseAccess(g.user, g.id, "editor");
  if ("error" in res) return res.error;

  const ctx = apiRowContext(g.user);
  let deleted;
  try {
    deleted = await withDatabaseLock(g.id, (tx) => deleteDatabaseRows(g.id, [g.rowId], tx, ctx));
  } catch (e) {
    if (e instanceof RowBatchError && e.code === "not_found") return apiError(NOT_FOUND_ROW, 404);
    throw e;
  }
  for (const row of deleted) dispatchRowEvents({ databaseId: g.id, rowId: row.id, before: row.cells, after: null });
  return apiSuccess({ id: g.rowId, deleted: true });
}
