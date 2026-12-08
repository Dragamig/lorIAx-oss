import { generateSecret, generateURI, verifySync } from "otplib";
import { encrypt, decrypt } from "@/lib/crypto";
import { secretContext } from "@/lib/crypto-format";

/** Émetteur affiché dans l'application d'authentification. */
export const TOTP_ISSUER = "LorIAx";
/** Pas RFC 6238 (secondes). */
export const TOTP_PERIOD_S = 30;

export function generateTotpSecret(): string {
  return generateSecret();
}

export function buildOtpauthUri(input: { secret: string; email: string }): string {
  return generateURI({ issuer: TOTP_ISSUER, label: input.email, secret: input.secret });
}

export type TotpCheck = { valid: true; timeStep: number } | { valid: false };

/**
 * Vérifie un code à 6 chiffres avec une tolérance de ±1 pas. Renvoie le pas
 * qui correspond, que l'appelant mémorise pour refuser le rejeu.
 */
export function checkTotp(secret: string, token: string, nowMs: number = Date.now()): TotpCheck {
  if (!/^\d{6}$/.test(token)) return { valid: false };
  try {
    const r = verifySync({
      secret,
      token,
      epoch: nowMs / 1000,
      epochTolerance: TOTP_PERIOD_S,
    });
    if (!r.valid) return { valid: false };
    // otplib type le résultat comme une union HOTP/TOTP ; en TOTP `timeStep` est toujours présent.
    const timeStep =
      "timeStep" in r && typeof r.timeStep === "number"
        ? r.timeStep
        : Math.floor(nowMs / 1000 / TOTP_PERIOD_S) + (typeof r.delta === "number" ? r.delta : 0);
    return { valid: true, timeStep };
  } catch {
    return { valid: false };
  }
}

export const totpSecretContext = (factorId: string): string =>
  secretContext("mfa_factors", "secret_encrypted", factorId);
export const encryptTotpSecret = (secret: string, factorId: string): string =>
  encrypt(secret, totpSecretContext(factorId));
export const decryptTotpSecret = (stored: string, factorId: string): string =>
  decrypt(stored, totpSecretContext(factorId));
