import { and, eq, isNotNull, sql } from "drizzle-orm";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { db } from "@/lib/db";
import { mfaChallenges, mfaFactors } from "@/lib/db/schema";
import logger from "@/lib/logger";

/** Durée de vie d'un défi WebAuthn. */
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** Données WebAuthn stockées dans `mfa_factors.credential`. */
export interface StoredPasskey {
  id: string;
  /** Clé publique COSE, base64url. */
  publicKey: string;
  counter: number;
  transports?: string[];
}

type Purpose = "register" | "login";

/** rpID et origine attendus, dérivés de l'URL publique de l'application. */
function relyingParty(): { rpID: string; origin: string } {
  const url = new URL(
    process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
  );
  return { rpID: url.hostname, origin: url.origin };
}

const toBase64Url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const fromBase64Url = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

// ─── Défis à usage unique ────────────────────────────────────────────────────

async function storeChallenge(userId: string, purpose: Purpose, challenge: string): Promise<void> {
  // Un seul défi en cours par compte et par usage.
  await db
    .delete(mfaChallenges)
    .where(and(eq(mfaChallenges.userId, userId), eq(mfaChallenges.purpose, purpose)));
  await db.insert(mfaChallenges).values({
    userId,
    purpose,
    challenge,
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
  });
}

/** Lit ET supprime le défi : un second appel (rejeu) ne trouve rien. */
async function consumeChallenge(userId: string, purpose: Purpose): Promise<string | null> {
  const rows = await db
    .delete(mfaChallenges)
    .where(and(eq(mfaChallenges.userId, userId), eq(mfaChallenges.purpose, purpose)))
    .returning({ challenge: mfaChallenges.challenge, expiresAt: mfaChallenges.expiresAt });
  const row = rows[0];
  if (!row || row.expiresAt.getTime() < Date.now()) return null;
  return row.challenge;
}

// ─── Lecture ─────────────────────────────────────────────────────────────────

async function listStoredPasskeys(userId: string): Promise<{ id: string; credential: StoredPasskey }[]> {
  const rows = await db
    .select({ id: mfaFactors.id, credential: mfaFactors.credential })
    .from(mfaFactors)
    .where(
      and(
        eq(mfaFactors.userId, userId),
        eq(mfaFactors.type, "passkey"),
        isNotNull(mfaFactors.verifiedAt),
      ),
    );
  return rows
    .filter((r) => r.credential && typeof (r.credential as StoredPasskey).id === "string")
    .map((r) => ({ id: r.id, credential: r.credential as StoredPasskey }));
}

// ─── Enrôlement ──────────────────────────────────────────────────────────────

export async function beginPasskeyRegistration(userId: string, email: string) {
  const { rpID } = relyingParty();
  const existing = await listStoredPasskeys(userId);
  const options = await generateRegistrationOptions({
    rpName: "LorIAx",
    rpID,
    userName: email || userId,
    userID: new TextEncoder().encode(userId),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({
      id: p.credential.id,
      transports: p.credential.transports,
    })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  });
  await storeChallenge(userId, "register", options.challenge);
  return options;
}

export type PasskeyRegistrationResult =
  | { ok: true; credential: StoredPasskey }
  | { ok: false };

export async function verifyPasskeyRegistration(
  userId: string,
  response: unknown,
): Promise<PasskeyRegistrationResult> {
  const expectedChallenge = await consumeChallenge(userId, "register");
  if (!expectedChallenge) return { ok: false };
  const { rpID, origin } = relyingParty();
  try {
    const verification = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: false,
    });
    if (!verification.verified || !verification.registrationInfo) return { ok: false };
    const c = verification.registrationInfo.credential;
    return {
      ok: true,
      credential: {
        id: c.id,
        publicKey: toBase64Url(c.publicKey),
        counter: c.counter,
        transports: c.transports,
      },
    };
  } catch (err) {
    logger.warn({ err }, "[mfa] enrôlement de clé d'accès refusé");
    return { ok: false };
  }
}

// ─── Connexion ───────────────────────────────────────────────────────────────

/** Options d'authentification, ou `null` si le compte n'a aucune clé d'accès. */
export async function beginPasskeyLogin(userId: string) {
  const passkeys = await listStoredPasskeys(userId);
  if (passkeys.length === 0) return null;
  const { rpID } = relyingParty();
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "preferred",
    allowCredentials: passkeys.map((p) => ({
      id: p.credential.id,
      transports: p.credential.transports,
    })),
  });
  await storeChallenge(userId, "login", options.challenge);
  return options;
}

/**
 * Vérifie l'assertion (JSON sérialisé). Le défi est consommé d'abord, quoi qu'il
 * arrive ensuite. Le compteur de signature doit progresser ; la mise à jour est
 * conditionnelle pour que deux requêtes concurrentes ne passent pas ensemble.
 */
export async function verifyPasskeyLogin(userId: string, assertion: string): Promise<boolean> {
  const expectedChallenge = await consumeChallenge(userId, "login");
  if (!expectedChallenge) return false;

  let response: AuthenticationResponseJSON;
  try {
    response = JSON.parse(assertion) as AuthenticationResponseJSON;
  } catch {
    return false;
  }
  if (!response || typeof response.id !== "string") return false;

  const passkeys = await listStoredPasskeys(userId);
  const match = passkeys.find((p) => p.credential.id === response.id);
  if (!match) return false;

  const { rpID, origin } = relyingParty();
  const stored = match.credential;
  let newCounter: number;
  try {
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: false,
      credential: {
        id: stored.id,
        publicKey: fromBase64Url(stored.publicKey),
        counter: stored.counter,
        transports: stored.transports,
      },
    });
    if (!verification.verified) return false;
    newCounter = verification.authenticationInfo.newCounter;
  } catch (err) {
    logger.warn({ err, factorId: match.id }, "[mfa] assertion de clé d'accès refusée");
    return false;
  }

  // Un compteur qui ne progresse pas signale un authentificateur cloné.
  // Les authentificateurs qui ne comptent pas renvoient toujours 0.
  if ((newCounter > 0 || stored.counter > 0) && newCounter <= stored.counter) {
    logger.warn({ factorId: match.id }, "[mfa] compteur de clé d'accès non croissant");
    return false;
  }

  const won = await db
    .update(mfaFactors)
    .set({ credential: { ...stored, counter: newCounter }, lastUsedAt: new Date() })
    .where(
      and(
        eq(mfaFactors.id, match.id),
        sql`(${mfaFactors.credential}->>'counter')::bigint = ${stored.counter}`,
      ),
    )
    .returning({ id: mfaFactors.id });
  return won.length > 0;
}
