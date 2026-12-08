import { randomInt, randomUUID } from "crypto";
import QRCode from "qrcode";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { mfaFactors, mfaBackupCodes, users } from "@/lib/db/schema";
import logger from "@/lib/logger";
import { hmacCandidates } from "@/lib/crypto";
import { auditSecurity } from "@/lib/audit/security-events";
import {
  buildOtpauthUri,
  checkTotp,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
} from "./totp";
import { consumeEnrollmentProof, needsEnrollmentProof, notifyFactorAdded } from "./enroll-proof";
import { verifyPasskeyLogin, verifyPasskeyRegistration } from "./passkey";

const BACKUP_CODE_COUNT = 10;
const BACKUP_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

// ─── Codes de secours ────────────────────────────────────────────────────────

/** Hachés d'un code : sous la clé courante d'abord, puis les clés précédentes. Lève sans clé. */
export function backupCodeHashes(normalized: string): string[] {
  return hmacCandidates(`mfa-backup:${normalized}`);
}

function hashBackupCode(normalized: string): string {
  return backupCodeHashes(normalized)[0];
}

/** Minuscules, sans espace ni tiret. */
function normalizeBackupCode(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function randomBackupCode(): string {
  let raw = "";
  for (let i = 0; i < 8; i++) raw += BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** Remplace les codes non utilisés par 10 nouveaux, renvoyés en clair une seule fois. */
export async function generateBackupCodes(userId: string): Promise<string[]> {
  const codes = new Set<string>();
  while (codes.size < BACKUP_CODE_COUNT) codes.add(randomBackupCode());
  const list = [...codes];
  // Hachage avant toute suppression : sans clé, rien n'est effacé.
  const rows = list.map((c) => ({ userId, codeHash: hashBackupCode(normalizeBackupCode(c)) }));
  await db.delete(mfaBackupCodes).where(eq(mfaBackupCodes.userId, userId));
  await db.insert(mfaBackupCodes).values(rows);
  return list;
}

async function consumeBackupCode(userId: string, input: string): Promise<boolean> {
  const normalized = normalizeBackupCode(input);
  if (normalized.length !== 8) return false;
  const rows = await db
    .update(mfaBackupCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(mfaBackupCodes.userId, userId),
        inArray(mfaBackupCodes.codeHash, backupCodeHashes(normalized)),
        isNull(mfaBackupCodes.usedAt),
      ),
    )
    .returning({ id: mfaBackupCodes.id });
  return rows.length > 0;
}

export async function countUnusedBackupCodes(userId: string): Promise<number> {
  const rows = await db
    .select({ id: mfaBackupCodes.id })
    .from(mfaBackupCodes)
    .where(and(eq(mfaBackupCodes.userId, userId), isNull(mfaBackupCodes.usedAt)));
  return rows.length;
}

/** Vrai si le compte a un mot de passe local (faux pour un compte LDAP). */
export async function hasLocalPassword(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return !!row?.passwordHash;
}

// ─── Lecture ─────────────────────────────────────────────────────────────────

/** Vrai si le compte a au moins un facteur vérifié. */
export async function hasVerifiedFactor(userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: mfaFactors.id })
    .from(mfaFactors)
    .where(and(eq(mfaFactors.userId, userId), isNotNull(mfaFactors.verifiedAt)))
    .limit(1);
  return rows.length > 0;
}

export async function listFactors(userId: string) {
  return db
    .select({
      id: mfaFactors.id,
      type: mfaFactors.type,
      name: mfaFactors.name,
      createdAt: mfaFactors.createdAt,
      lastUsedAt: mfaFactors.lastUsedAt,
    })
    .from(mfaFactors)
    .where(and(eq(mfaFactors.userId, userId), isNotNull(mfaFactors.verifiedAt)));
}

// ─── Vérification à la connexion ─────────────────────────────────────────────

export type SecondFactorResult =
  | { ok: true; method: "totp" | "backup" | "passkey" }
  | { ok: false; reason: "invalid" };

async function verifyTotpForUser(userId: string, code: string): Promise<boolean> {
  const factors = await db
    .select({
      id: mfaFactors.id,
      secretEncrypted: mfaFactors.secretEncrypted,
      lastUsedStep: mfaFactors.lastUsedStep,
    })
    .from(mfaFactors)
    .where(
      and(
        eq(mfaFactors.userId, userId),
        eq(mfaFactors.type, "totp"),
        isNotNull(mfaFactors.verifiedAt),
      ),
    );

  for (const f of factors) {
    if (!f.secretEncrypted) continue;
    let secret: string;
    try {
      secret = decryptTotpSecret(f.secretEncrypted, f.id);
    } catch (err) {
      logger.error({ err, factorId: f.id }, "[mfa] secret TOTP illisible");
      continue;
    }
    const check = checkTotp(secret, code);
    if (!check.valid) continue;
    // Anti-rejeu : un pas déjà consommé (ou antérieur) est refusé.
    if (f.lastUsedStep != null && check.timeStep <= f.lastUsedStep) return false;
    // Mise à jour conditionnelle : la requête concurrente qui rejoue le même code perd.
    const won = await db
      .update(mfaFactors)
      .set({ lastUsedStep: check.timeStep, lastUsedAt: new Date() })
      .where(
        and(
          eq(mfaFactors.id, f.id),
          // pas strictement supérieur au dernier pas accepté
          f.lastUsedStep == null
            ? isNull(mfaFactors.lastUsedStep)
            : eq(mfaFactors.lastUsedStep, f.lastUsedStep),
        ),
      )
      .returning({ id: mfaFactors.id });
    return won.length > 0;
  }
  return false;
}

/** Vérifie le second facteur à la connexion : code TOTP, code de secours ou clé d'accès. */
export async function verifySecondFactor(
  userId: string,
  input: { totp?: string; backupCode?: string; passkey?: string },
): Promise<SecondFactorResult> {
  if (input.passkey) {
    return (await verifyPasskeyLogin(userId, input.passkey))
      ? { ok: true, method: "passkey" }
      : { ok: false, reason: "invalid" };
  }
  if (input.totp) {
    return (await verifyTotpForUser(userId, input.totp.replace(/\s/g, "")))
      ? { ok: true, method: "totp" }
      : { ok: false, reason: "invalid" };
  }
  if (input.backupCode) {
    return (await consumeBackupCode(userId, input.backupCode))
      ? { ok: true, method: "backup" }
      : { ok: false, reason: "invalid" };
  }
  return { ok: false, reason: "invalid" };
}

// ─── Enrôlement TOTP ─────────────────────────────────────────────────────────

export async function beginTotpEnrollment(userId: string, email: string, name?: string) {
  // Un seul enrôlement en cours par compte.
  await db
    .delete(mfaFactors)
    .where(and(eq(mfaFactors.userId, userId), eq(mfaFactors.type, "totp"), isNull(mfaFactors.verifiedAt)));

  const secret = generateTotpSecret();
  const factorId = randomUUID();
  const [row] = await db
    .insert(mfaFactors)
    .values({
      id: factorId,
      userId,
      type: "totp",
      name: (name?.trim() || "Application d'authentification").slice(0, 80),
      secretEncrypted: encryptTotpSecret(secret, factorId),
    })
    .returning({ id: mfaFactors.id });

  const otpauthUri = buildOtpauthUri({ secret, email });
  const qrDataUrl = await QRCode.toDataURL(otpauthUri, { margin: 1, width: 240 });
  return { factorId: row.id, secret, otpauthUri, qrDataUrl };
}

export type CompleteEnrollmentResult =
  | { ok: true; backupCodes?: string[] }
  | { ok: false; reason: "not_found" | "invalid" | "email_proof" };

export async function completeTotpEnrollment(
  userId: string,
  factorId: string,
  code: string,
  emailCode?: string,
): Promise<CompleteEnrollmentResult> {
  const [factor] = await db
    .select({
      id: mfaFactors.id,
      secretEncrypted: mfaFactors.secretEncrypted,
      verifiedAt: mfaFactors.verifiedAt,
    })
    .from(mfaFactors)
    .where(and(eq(mfaFactors.id, factorId), eq(mfaFactors.userId, userId), eq(mfaFactors.type, "totp")))
    .limit(1);
  if (!factor || factor.verifiedAt || !factor.secretEncrypted) return { ok: false, reason: "not_found" };

  const check = checkTotp(decryptTotpSecret(factor.secretEncrypted, factor.id), code.replace(/\s/g, ""));
  if (!check.valid) return { ok: false, reason: "invalid" };

  // Premier facteur : le mot de passe seul ne suffit pas, le code reçu par e-mail est exigé.
  if ((await needsEnrollmentProof(userId)) && !(await consumeEnrollmentProof(userId, emailCode))) {
    return { ok: false, reason: "email_proof" };
  }

  const hadFactorBefore = await hasVerifiedFactor(userId);
  const updated = await db
    .update(mfaFactors)
    .set({ verifiedAt: new Date(), lastUsedStep: check.timeStep, lastUsedAt: new Date() })
    .where(and(eq(mfaFactors.id, factorId), isNull(mfaFactors.verifiedAt)))
    .returning({ id: mfaFactors.id });
  if (updated.length === 0) return { ok: false, reason: "not_found" };
  auditSecurity("mfa_factor_added", { userId, result: "success", details: { factorId, type: "totp" } });
  await notifyFactorAdded(userId, "totp");

  // Premier facteur : les codes de secours sont livrés maintenant, une seule fois.
  const needCodes = !hadFactorBefore || (await countUnusedBackupCodes(userId)) === 0;
  return needCodes ? { ok: true, backupCodes: await generateBackupCodes(userId) } : { ok: true };
}

// ─── Enrôlement d'une clé d'accès ────────────────────────────────────────────

/** Vérifie l'attestation, enregistre la clé et livre les codes de secours au premier facteur. */
export async function completePasskeyEnrollment(
  userId: string,
  response: unknown,
  name?: string,
  emailCode?: string,
): Promise<CompleteEnrollmentResult> {
  // Preuve e-mail vérifiée avant l'attestation : le défi WebAuthn n'est pas consommé en cas de refus.
  if ((await needsEnrollmentProof(userId)) && !(await consumeEnrollmentProof(userId, emailCode))) {
    return { ok: false, reason: "email_proof" };
  }
  const verified = await verifyPasskeyRegistration(userId, response);
  if (!verified.ok) return { ok: false, reason: "invalid" };

  const hadFactorBefore = await hasVerifiedFactor(userId);
  const [row] = await db
    .insert(mfaFactors)
    .values({
      userId,
      type: "passkey",
      name: (name?.trim() || "Clé d'accès").slice(0, 80),
      credential: verified.credential,
      verifiedAt: new Date(),
    })
    .returning({ id: mfaFactors.id });
  auditSecurity("mfa_factor_added", {
    userId,
    result: "success",
    details: { factorId: row.id, type: "passkey" },
  });
  await notifyFactorAdded(userId, "passkey");

  const needCodes = !hadFactorBefore || (await countUnusedBackupCodes(userId)) === 0;
  return needCodes ? { ok: true, backupCodes: await generateBackupCodes(userId) } : { ok: true };
}

// ─── Retrait ─────────────────────────────────────────────────────────────────

export type RemoveFactorResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "last_factor" };

/**
 * Retire un facteur. `requireFactor` (admin, super_admin) interdit de retirer
 * le dernier facteur vérifié ; sinon, retirer le dernier efface aussi les codes
 * de secours devenus sans objet.
 */
export async function removeFactor(
  userId: string,
  factorId: string,
  opts: { requireFactor: boolean },
): Promise<RemoveFactorResult> {
  const all = await db
    .select({ id: mfaFactors.id, verifiedAt: mfaFactors.verifiedAt })
    .from(mfaFactors)
    .where(eq(mfaFactors.userId, userId));
  const target = all.find((f) => f.id === factorId);
  if (!target) return { ok: false, reason: "not_found" };

  const verified = all.filter((f) => f.verifiedAt);
  const isLastVerified = !!target.verifiedAt && verified.length <= 1;
  if (isLastVerified && opts.requireFactor) return { ok: false, reason: "last_factor" };

  await db.delete(mfaFactors).where(and(eq(mfaFactors.id, factorId), eq(mfaFactors.userId, userId)));
  if (isLastVerified) await db.delete(mfaBackupCodes).where(eq(mfaBackupCodes.userId, userId));
  auditSecurity("mfa_factor_removed", { userId, result: "success", details: { factorId } });
  return { ok: true };
}
