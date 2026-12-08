import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import logger from "@/lib/logger";
import { redactValue, sanitizeLogString } from "@/lib/log/sanitize";

export type AuditOutcome = "success" | "failure" | "denied";

export interface AuditContext {
  /** Résultat normalisé de l'action. */
  outcome?: AuditOutcome;
  /** Cible de l'action (type:identifiant), sans donnée personnelle ni secret. */
  target?: string;
  /** Identifiant de la requête HTTP d'origine. */
  requestId?: string;
}

/**
 * Journalise une action pour la piste d'audit : une ligne en base (ajout seul) et une
 * ligne JSON structurée (horodatage, acteur, action, cible, résultat, IP, identifiant de
 * requête) sur le journal applicatif, donc expédiable vers un collecteur.
 * Les détails passent par le filtre de rédaction : jamais de secret ni de jeton, ni de
 * retour à la ligne forgé. Écriture sans attente : ne bloque jamais l'appelant.
 */
export function auditLog(
  action: string,
  userId: string | null,
  details?: Record<string, unknown>,
  ip?: string,
  ctx: AuditContext = {},
): void {
  const safeDetails = details ? (redactValue(details) as Record<string, unknown>) : null;
  const outcome = ctx.outcome ?? (typeof details?.result === "string" ? sanitizeLogString(details.result).slice(0, 16) : null);
  const requestId = ctx.requestId ?? null;
  const target = ctx.target ? sanitizeLogString(ctx.target).slice(0, 200) : undefined;
  const safeAction = sanitizeLogString(action).slice(0, 255);
  db.insert(auditLogs)
    .values({
      userId,
      action: safeAction,
      details: safeDetails,
      ip: ip ?? null,
      outcome,
      requestId,
    })
    .then(() => undefined, (err) => {
      logger.error({ err, action: safeAction, userId }, "[audit] Failed to write audit log");
    });
  // La ligne structurée part même si l'écriture en base échoue : c'est l'exemplaire
  // que le collecteur distant conserve hors de portée d'un attaquant de la base.
  logger.info(
    {
      event: "audit",
      actor: userId,
      action: safeAction,
      target,
      outcome: outcome ?? undefined,
      ip: ip ?? undefined,
      requestId: requestId ?? undefined,
      details: safeDetails ?? undefined,
    },
    "[audit] %s",
    safeAction,
  );
}
