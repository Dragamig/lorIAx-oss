/**
 * Empreinte d'un identifiant pour les journaux (adresse électronique, clé de quota).
 *
 * HMAC-SHA-256 sous une clé serveur : `LOG_FINGERPRINT_KEY` si définie, sinon une clé
 * dérivée de `ENCRYPTION_KEY` (domaine distinct, jamais la clé de chiffrement elle-même).
 * Sans clé, une empreinte non salée marquée `u1:` est produite plutôt que de lever : la
 * journalisation ne doit jamais faire échouer une requête.
 *
 * Format : `h1:<32 hex>` (HMAC) ; les empreintes antérieures (32 hex sans préfixe,
 * SHA-256 tronqué) restent lisibles en base. `fingerprintCandidates` rend les deux
 * formes pour retrouver un identifiant dans l'historique. Ce module n'importe rien de `next/*`.
 */
import { createHash, createHmac } from "crypto";

const DERIVATION_LABEL = "loriax:log-fingerprint:v1";

function fingerprintKey(): Buffer | null {
  const dedicated = process.env.LOG_FINGERPRINT_KEY?.trim();
  if (dedicated) return createHmac("sha256", dedicated).update(DERIVATION_LABEL).digest();
  const master = process.env.ENCRYPTION_KEY?.trim();
  if (master) return createHmac("sha256", Buffer.from(master, "base64")).update(DERIVATION_LABEL).digest();
  return null;
}

/** Empreinte ancienne (SHA-256 tronqué, non salée), conservée pour les clés de quota et la recherche historique. */
export function legacyFingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

/** Empreinte à clé, destinée aux journaux. */
export function logFingerprint(value: string): string {
  const key = fingerprintKey();
  if (!key) return `u1:${legacyFingerprint(value)}`;
  return `h1:${createHmac("sha256", key).update(value).digest("hex").slice(0, 32)}`;
}

/** Toutes les formes sous lesquelles `value` peut figurer dans `audit_logs` (récente d'abord). */
export function fingerprintCandidates(value: string): string[] {
  return [logFingerprint(value), legacyFingerprint(value)];
}
