import { eq, inArray, isNotNull, and } from "drizzle-orm";
import { organizationMembers } from "@/lib/db/schema-org";
import { db } from "@/lib/db";
import { mfaBackupCodes, mfaFactors, users } from "@/lib/db/schema";
import { auditSecurity } from "@/lib/audit/security-events";
import { sendEmail } from "@/lib/email/send";
import { mfaResetByAdminEmail } from "@/lib/email/templates/mfa-enrollment";
import logger from "@/lib/logger";

/** Rôle global d'un compte, ou null s'il n'existe pas. */
export async function findUserRole(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ globalRole: users.globalRole })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.globalRole ?? null;
}

/** Supprime tous les facteurs (même non vérifiés) et les codes de secours d'un compte. */
export async function resetUserMfa(userId: string, actorId?: string): Promise<void> {
  await db.delete(mfaFactors).where(eq(mfaFactors.userId, userId));
  await db.delete(mfaBackupCodes).where(eq(mfaBackupCodes.userId, userId));
  auditSecurity("mfa_reset_by_admin", {
    userId,
    result: "success",
    details: { actorId },
  });
}

/** Nombre de facteurs vérifiés par compte, pour les comptes demandés. */
export async function listMfaStatus(
  userIds: string[],
): Promise<{ userId: string; factorCount: number }[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({ userId: mfaFactors.userId })
    .from(mfaFactors)
    .where(and(inArray(mfaFactors.userId, userIds), isNotNull(mfaFactors.verifiedAt)));
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.userId, (counts.get(r.userId) ?? 0) + 1);
  return userIds.map((userId) => ({ userId, factorCount: counts.get(userId) ?? 0 }));
}

/**
 * Organisations de la cible que l'acteur n'administre pas (pas de ligne
 * `owner` ou `admin`). La MFA est globale au compte : réinitialiser celle d'un
 * compte présent dans une telle organisation déborderait du périmètre de l'acteur.
 */
export async function findUnmanagedOrgIds(actorId: string, targetId: string): Promise<string[]> {
  const targetRows = await db
    .select({ orgId: organizationMembers.organizationId })
    .from(organizationMembers)
    .where(eq(organizationMembers.userId, targetId));
  if (targetRows.length === 0) return [];
  const actorRows = await db
    .select({ orgId: organizationMembers.organizationId, role: organizationMembers.role })
    .from(organizationMembers)
    .where(eq(organizationMembers.userId, actorId));
  const managed = new Set(
    actorRows.filter((r) => r.role === "owner" || r.role === "admin").map((r) => r.orgId),
  );
  return targetRows.map((r) => r.orgId).filter((id) => !managed.has(id));
}

/** Prévient le titulaire que son MFA a été réinitialisée par un admin (sans bloquer l'opération). */
export async function notifyMfaReset(userId: string): Promise<void> {
  try {
    const [row] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
    if (!row?.email) return;
    const tpl = mfaResetByAdminEmail({ userName: row.name || row.email });
    await sendEmail({ to: row.email, subject: tpl.subject, html: tpl.html, text: tpl.text });
  } catch (err) {
    logger.warn({ err }, "[mfa] notification de réinitialisation non envoyée");
  }
}
