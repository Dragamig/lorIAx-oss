/**
 * Provenance « données externes » d'un contexte d'exécution (item 49, V2.3.2).
 *
 * Un contexte est externe quand il vient d'un webhook entrant, ou quand la
 * ligne traitée a été écrite par un automatisme webhook (l'historique de ligne
 * porte la source `automation` et l'identifiant de l'automatisme). La donnée
 * externe qui transite par une cellule reste donc marquée pour les
 * déclencheurs suivants (row_*, cron, date_reached, value_changed).
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { userDatabaseAutomations } from "@/lib/db/schema";
import { databaseRowChanges } from "@/lib/db/schema-row-activity";
import type { ExecutionContext } from "@/lib/automations/actions/types";

export async function isExternalContext(
  ctx: Pick<ExecutionContext, "event" | "databaseId" | "rowId">
): Promise<boolean> {
  if (ctx.event === "webhook_inbound") return true;
  if (!ctx.databaseId || !ctx.rowId) return false;
  const rows = await db
    .select({ id: databaseRowChanges.id })
    .from(databaseRowChanges)
    .innerJoin(userDatabaseAutomations, eq(userDatabaseAutomations.id, databaseRowChanges.automationId))
    .where(
      and(
        eq(databaseRowChanges.databaseId, ctx.databaseId),
        eq(databaseRowChanges.rowId, ctx.rowId),
        eq(databaseRowChanges.source, "automation"),
        eq(userDatabaseAutomations.triggerType, "webhook_inbound")
      )
    )
    .limit(1);
  return rows.length > 0;
}
