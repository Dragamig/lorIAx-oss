import { db } from "@/lib/db";
import { userDatabaseColumns, userDatabaseRows } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { authenticateApiRequest, requireScope } from "@/lib/api/auth-api";
import { apiSuccess, apiError } from "@/lib/api/response";
import { readJsonBody } from "@/lib/api/read-json-body";
import { requireApiDatabaseAccess } from "@/lib/databases/api-access";
import { validateApiCells } from "@/lib/databases/api-cells";
import { normalizeOptions } from "@/components/editor/extensions/database-block/options";
import {
  applyOptionFormat,
  findDuplicateName,
  isWritableType,
  reservedNameError,
  sanitizeColumnConfig,
} from "@/lib/databases/api-column-config";
import { clearGroupByForColumn } from "@/lib/databases/api-views";
import { deleteColumnWithPair, stripInverseColumnId } from "@/lib/databases/relation-columns";
import { setRowChangeContext, SKIP_ROW_HISTORY } from "@/lib/databases/row-change-context";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string; columnId: string }> };

const idSchema = z.string().uuid();

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    type: z.string().optional(),
    config: z.unknown().optional(),
    // Renommage d'options de select : { "Ancien": "Nouveau" }, répercuté sur les lignes.
    renamedOptions: z.record(z.string(), z.string()).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Aucun champ à modifier");

function present(c: { id: string; name: string; type: string; config: unknown; position: number }) {
  return { id: c.id, name: c.name, type: c.type, config: c.config, position: c.position };
}

type Failure = { status: number; message: string };
type Outcome<T> = { ok: true; value: T } | { ok: false; failure: Failure };
const fail = (status: number, message: string): { ok: false; failure: Failure } => ({
  ok: false,
  failure: { status, message },
});

/** PATCH /api/v1/databases/{id}/columns/{columnId} : renomme, change le type ou la config (options de select). */
export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const { id, columnId } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  if (!idSchema.safeParse(columnId).success) return apiError("Colonne introuvable", 404);

  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = updateSchema.safeParse(read.body);
  if (!parsed.success) return apiError("Données invalides", 400);
  const input = parsed.data;

  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  const outcome = await db.transaction(async (tx): Promise<Outcome<typeof userDatabaseColumns.$inferSelect>> => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
    const columns = await tx.select().from(userDatabaseColumns).where(eq(userDatabaseColumns.databaseId, id));
    const existing = columns.find((c) => c.id === columnId);
    if (!existing) return fail(404, "Colonne introuvable");
    if (!isWritableType(existing.type)) {
      return fail(403, `Colonne de type ${existing.type} non modifiable via l'API`);
    }

    const updates: { name?: string; type?: "text"; config?: Record<string, unknown> } = {};
    if (input.name !== undefined) {
      const reserved = reservedNameError(input.name);
      if (reserved) return fail(400, reserved);
      const others = columns.filter((c) => c.id !== columnId).map((c) => c.name);
      if (findDuplicateName([...others, input.name]) !== null) {
        return fail(400, `Une colonne nommée « ${input.name} » existe déjà`);
      }
      updates.name = input.name;
    }

    const finalType = input.type ?? existing.type;
    if (input.type !== undefined) {
      if (!isWritableType(input.type)) return fail(400, `Type de colonne non pris en charge via l'API : ${input.type}`);
      if (input.type !== existing.type) updates.type = input.type as "text";
    }
    const typeChanged = updates.type !== undefined;
    if (typeChanged && input.renamedOptions) return fail(400, "renamedOptions : incompatible avec un changement de type");
    if (input.renamedOptions && finalType !== "select") return fail(400, "renamedOptions : réservé aux colonnes select");

    const existingCfg = stripInverseColumnId(existing.config);
    if (input.config !== undefined || typeChanged) {
      const cfg = sanitizeColumnConfig(finalType, input.config);
      if (!cfg.ok) return fail(400, cfg.error);
      // Changement de type : ancienne config abandonnée. Sinon la config fournie complète l'existante.
      updates.config = { ...(typeChanged ? {} : existingCfg), ...cfg.config };
    }

    // Changement de type : toutes les cellules non vides doivent être valides pour le nouveau type.
    if (typeChanged) {
      const target = [{ id: columnId, name: existing.name, type: finalType, config: updates.config ?? {} }];
      const rows = await tx
        .select({ id: userDatabaseRows.id, cells: userDatabaseRows.cells })
        .from(userDatabaseRows)
        .where(eq(userDatabaseRows.databaseId, id));
      let incompatible = 0;
      for (const r of rows) {
        const v = ((r.cells as Record<string, unknown> | null) ?? {})[columnId];
        if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) continue;
        if (!validateApiCells({ [columnId]: v }, target).ok) incompatible++;
      }
      if (incompatible > 0) {
        return fail(409, `Changement de type impossible : ${incompatible} ligne(s) ont une valeur incompatible avec le type ${finalType}`);
      }
    }

    // Options de select : répercussion des renommages, refus de retirer une option utilisée.
    let renameMap: Map<string, string> | null = null;
    const optionsTouched = !typeChanged && finalType === "select" && (input.config !== undefined || input.renamedOptions !== undefined);
    if (optionsTouched) {
      const nextCfg = updates.config ?? existingCfg;
      // Les options peuvent être stockées en objets { label, color } : on raisonne sur les libellés.
      const currentOptions = normalizeOptions(existingCfg.options);
      const nextOptions = normalizeOptions(nextCfg.options);
      renameMap = new Map(Object.entries(input.renamedOptions ?? {}));
      for (const [from, to] of renameMap) {
        if (!currentOptions.includes(from)) return fail(400, `Option à renommer introuvable : ${from}`);
        if (!nextOptions.includes(to)) return fail(400, `Option renommée absente des options : ${to}`);
        if (nextOptions.includes(from)) return fail(400, `Option renommée encore présente : ${from}`);
      }
      if (new Set(renameMap.values()).size !== renameMap.size) return fail(400, "renamedOptions : cibles en double");

      if (updates.config && updates.config.options !== undefined) {
        updates.config = { ...updates.config, options: applyOptionFormat(existingCfg.options, updates.config.options, renameMap) };
      }

      const removed = currentOptions.filter((o) => !nextOptions.includes(o) && !renameMap!.has(o));
      const multipleChanged = (existingCfg.multiple === true) !== (nextCfg.multiple === true);
      if (removed.length > 0 || renameMap.size > 0 || multipleChanged) {
        const rows = await tx
          .select({ id: userDatabaseRows.id, cells: userDatabaseRows.cells })
          .from(userDatabaseRows)
          .where(eq(userDatabaseRows.databaseId, id));
        const toRewrite: { id: string; cells: Record<string, unknown> }[] = [];
        const usedRemoved = new Set<string>();
        let hasValue = false;
        for (const r of rows) {
          const cells = (r.cells as Record<string, unknown> | null) ?? {};
          const v = cells[columnId];
          if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) continue;
          hasValue = true;
          const values = Array.isArray(v) ? v : [v];
          for (const x of values) if (typeof x === "string" && removed.includes(x)) usedRemoved.add(x);
          if (values.some((x) => typeof x === "string" && renameMap!.has(x))) {
            const mapped = [...new Set(values.map((x) => (typeof x === "string" && renameMap!.has(x) ? renameMap!.get(x)! : x)))];
            toRewrite.push({ id: r.id, cells: { ...cells, [columnId]: Array.isArray(v) ? mapped : mapped[0] } });
          }
        }
        if (usedRemoved.size > 0) {
          return fail(409, `Option(s) utilisée(s) par des lignes : ${[...usedRemoved].join(", ")}`);
        }
        if (multipleChanged && hasValue) {
          return fail(409, "Impossible de changer multiple : des lignes ont déjà une valeur");
        }
        if (toRewrite.length > 0) {
          await setRowChangeContext(tx, SKIP_ROW_HISTORY);
          for (const r of toRewrite) {
            await tx.update(userDatabaseRows).set({ cells: r.cells }).where(eq(userDatabaseRows.id, r.id));
          }
        }
      }
    }

    if (typeChanged && existing.type === "select") await clearGroupByForColumn(tx, id, columnId);

    const toSet = { ...updates };
    if (Object.keys(toSet).length === 0) return { ok: true, value: existing };
    const [updated] = await tx
      .update(userDatabaseColumns)
      .set(toSet)
      .where(and(eq(userDatabaseColumns.id, columnId), eq(userDatabaseColumns.databaseId, id)))
      .returning();
    return { ok: true, value: updated };
  });

  if (!outcome.ok) return apiError(outcome.failure.message, outcome.failure.status);
  return apiSuccess(present(outcome.value));
}

/** DELETE /api/v1/databases/{id}/columns/{columnId} : supprime la colonne et purge ses cellules. */
export async function DELETE(request: Request, { params }: Ctx) {
  const auth = await authenticateApiRequest(request);
  if ("error" in auth) return auth.error;
  const scopeErr = requireScope(auth.user, "databases:write");
  if (scopeErr) return scopeErr;

  const { id, columnId } = await params;
  if (!idSchema.safeParse(id).success) return apiError("Base de données introuvable", 404);
  if (!idSchema.safeParse(columnId).success) return apiError("Colonne introuvable", 404);

  const res = await requireApiDatabaseAccess(auth.user, id, "editor");
  if ("error" in res) return res.error;

  const outcome = await db.transaction(async (tx): Promise<Outcome<null>> => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
    const [existing] = await tx
      .select()
      .from(userDatabaseColumns)
      .where(and(eq(userDatabaseColumns.id, columnId), eq(userDatabaseColumns.databaseId, id)))
      .limit(1);
    if (!existing) return fail(404, "Colonne introuvable");
    if (!isWritableType(existing.type)) {
      return fail(403, `Colonne de type ${existing.type} non supprimable via l'API`);
    }
    await deleteColumnWithPair(tx, { databaseId: id, columnId, alsoDeleteInverse: false });
    await clearGroupByForColumn(tx, id, columnId);
    return { ok: true, value: null };
  });

  if (!outcome.ok) return apiError(outcome.failure.message, outcome.failure.status);
  return apiSuccess({ id: columnId, deleted: true });
}
