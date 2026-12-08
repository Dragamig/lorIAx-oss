import { randomInt, timingSafeEqual } from "crypto";
import { and, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { mfaChallenges, mfaFactors, users } from "@/lib/db/schema";
import { isQuotaExceeded } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email/send";
import { mfaEnrollmentCodeEmail, mfaFactorAddedEmail } from "@/lib/email/templates/mfa-enrollment";
import logger from "@/lib/logger";
import { hmacCandidates } from "@/lib/crypto";

/**
 * Preuve supplémentaire à l'enrôlement du PREMIER facteur : un code à usage
 * unique envoyé à l'adresse du compte. Sans elle, un mot de passe volé suffirait
 * à un attaquant pour enrôler son propre facteur (ASVS V6.3.3, L2-2).
 */
const PROOF_TTL_MS = 10 * 60 * 1000;
const PURPOSE = "enroll_proof" as const;
/** Voie de secours : code généré par un administrateur, transmis hors bande (24 h). */
const ADMIN_PURPOSE = "enroll_admin" as const;
export const ADMIN_CODE_TTL_MS = 24 * 60 * 60 * 1000;
const SEND_TIERS = [
  { maxRequests: 3, windowMs: 10 * 60 * 1000 },
  { maxRequests: 10, windowMs: 60 * 60 * 1000 },
] as const;
const CHECK_TIERS = [
  { maxRequests: 5, windowMs: 10 * 60 * 1000 },
  { maxRequests: 15, windowMs: 60 * 60 * 1000 },
] as const;

/** Hachés d'un code : sous la clé courante d'abord, puis les clés précédentes. Lève sans clé. */
function hashCandidates(userId: string, code: string): string[] {
  return hmacCandidates(`mfa-enroll-proof:${userId}:${code}`);
}

function hashCode(userId: string, code: string): string {
  return hashCandidates(userId, code)[0];
}

/** Vrai tant que le compte n'a aucun facteur vérifié (premier enrôlement). */
export async function needsEnrollmentProof(userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: mfaFactors.id })
    .from(mfaFactors)
    .where(and(eq(mfaFactors.userId, userId), isNotNull(mfaFactors.verifiedAt)))
    .limit(1);
  return rows.length === 0;
}

export type IssueProofResult = { required: boolean; sent: boolean };

/** Envoie un code à 6 chiffres par e-mail (un seul en cours par compte). */
export async function issueEnrollmentProof(userId: string, email: string): Promise<IssueProofResult> {
  if (!(await needsEnrollmentProof(userId))) return { required: false, sent: false };
  if (await isQuotaExceeded(`mfa-enroll-proof-send:${userId}`, SEND_TIERS)) {
    return { required: true, sent: false };
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.delete(mfaChallenges).where(and(eq(mfaChallenges.userId, userId), eq(mfaChallenges.purpose, PURPOSE)));
  await db.insert(mfaChallenges).values({
    userId,
    purpose: PURPOSE,
    challenge: hashCode(userId, code),
    expiresAt: new Date(Date.now() + PROOF_TTL_MS),
  });
  const [row] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  const tpl = mfaEnrollmentCodeEmail({
    userName: row?.name || email,
    code,
    expiresInMinutes: PROOF_TTL_MS / 60000,
  });
  const res = await sendEmail({ to: email, subject: tpl.subject, html: tpl.html, text: tpl.text });
  if (!res.success) logger.warn("[mfa] code d'enrôlement non envoyé");
  return { required: true, sent: res.success };
}

/**
 * Génère un code d'enrôlement à usage unique pour `userId` (valable 24 h, un seul en
 * cours), à transmettre hors bande. Seul son HMAC est stocké. Pas d'envoi d'e-mail :
 * c'est précisément la voie de secours quand l'e-mail est indisponible.
 */
export async function issueAdminEnrollmentCode(
  userId: string,
): Promise<{ code: string; expiresAt: Date }> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + ADMIN_CODE_TTL_MS);
  await db.delete(mfaChallenges).where(and(eq(mfaChallenges.userId, userId), eq(mfaChallenges.purpose, ADMIN_PURPOSE)));
  await db.insert(mfaChallenges).values({
    userId,
    purpose: ADMIN_PURPOSE,
    challenge: hashCode(userId, code),
    expiresAt,
  });
  return { code, expiresAt };
}

/**
 * Consomme le code (usage unique, essais limités). Vrai si la preuve est valide.
 * Accepte le code reçu par e-mail ou le code délivré par un administrateur.
 */
export async function consumeEnrollmentProof(userId: string, input: unknown): Promise<boolean> {
  if (typeof input !== "string") return false;
  const code = input.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return false;
  if (await isQuotaExceeded(`mfa-enroll-proof-check:${userId}`, CHECK_TIERS)) return false;

  const rows = await db
    .select({ id: mfaChallenges.id, challenge: mfaChallenges.challenge })
    .from(mfaChallenges)
    .where(
      and(
        eq(mfaChallenges.userId, userId),
        inArray(mfaChallenges.purpose, [PURPOSE, ADMIN_PURPOSE]),
        gt(mfaChallenges.expiresAt, new Date()),
      ),
    );
  const candidates = hashCandidates(userId, code).map((h) => Buffer.from(h));
  const row = rows.find((r) => {
    const a = Buffer.from(r.challenge);
    return candidates.some((b) => a.length === b.length && timingSafeEqual(a, b));
  });
  if (!row) return false;
  // Suppression conditionnelle : une requête concurrente rejouant le code perd.
  const gone = await db.delete(mfaChallenges).where(eq(mfaChallenges.id, row.id)).returning({ id: mfaChallenges.id });
  return gone.length > 0;
}

/** Prévient le titulaire qu'un facteur vient d'être ajouté (sans bloquer l'enrôlement). */
export async function notifyFactorAdded(userId: string, factorType: "totp" | "passkey"): Promise<void> {
  try {
    const [row] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
    if (!row?.email) return;
    const tpl = mfaFactorAddedEmail({ userName: row.name || row.email, factorType });
    await sendEmail({ to: row.email, subject: tpl.subject, html: tpl.html, text: tpl.text });
  } catch (err) {
    logger.warn({ err }, "[mfa] notification d'ajout de facteur non envoyée");
  }
}
