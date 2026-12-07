/**
 * Module unique de chiffrement symétrique de l'application (AES-256-GCM).
 * Politique : docs/securite/politique-cryptographique.md.
 *
 * Format v1 : `v1:<iv 12 octets hex>:<étiquette 16 octets hex>:<chiffré hex>`, avec
 * donnée associée (AAD) = contexte obligatoire (voir `secretContext`).
 * Écriture : ancien format par défaut, v1 si `ENCRYPTION_WRITE_FORMAT=v1`.
 * Lecture : v1 et ancien format `iv16:étiquette:chiffré` (sans préfixe, sans AAD).
 * Clés : `ENCRYPTION_KEY` (courante, seule utilisée pour chiffrer) puis les clés de
 * `ENCRYPTION_KEYS_PREVIOUS` (liste base64 séparée par des virgules, lecture seule,
 * pour une rotation). Ce module n'importe rien de `next/*`.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "crypto";
import { V1_PREFIX, isEncrypted, isEncryptedV1, isLegacyEncrypted } from "./crypto-format";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const LEGACY_IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;

function parseKey(raw: string, name: string): Buffer {
  const buf = Buffer.from(raw.trim(), "base64");
  if (buf.length !== KEY_LENGTH) {
    throw new Error(`${name} doit faire 32 octets (base64 de 44 caractères)`);
  }
  return buf;
}

function getEncryptionKey(): Buffer {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    throw new Error(
      "ENCRYPTION_KEY non définie. Générer avec : openssl rand -base64 32"
    );
  }
  return parseKey(key, "ENCRYPTION_KEY");
}

/** Clés de déchiffrement : courante d'abord, puis les anciennes. */
function getDecryptionKeys(): Buffer[] {
  const keys = [getEncryptionKey()];
  const previous = process.env.ENCRYPTION_KEYS_PREVIOUS;
  if (previous) {
    for (const raw of previous.split(",")) {
      if (raw.trim()) keys.push(parseKey(raw, "ENCRYPTION_KEYS_PREVIOUS"));
    }
  }
  return keys;
}

/**
 * HMAC-SHA-256 de `message` sous chaque clé (courante d'abord, puis les clés de
 * `ENCRYPTION_KEYS_PREVIOUS`). Lève si `ENCRYPTION_KEY` est absente : jamais de
 * clé vide. Écrire avec le premier, vérifier contre tous (rotation sans coupure).
 */
export function hmacCandidates(message: string): string[] {
  return getDecryptionKeys().map((key) => createHmac("sha256", key).update(message).digest("hex"));
}

export type WriteFormat = "legacy" | "v1";

/**
 * Format d'écriture (`ENCRYPTION_WRITE_FORMAT`, défaut `legacy`). Déploiement en
 * deux temps : la version N lit v1 et l'ancien format mais écrit l'ancien, pour
 * qu'un retour arrière reste possible ; la version N+1 passe le défaut à `v1`.
 */
export function getWriteFormat(): WriteFormat {
  return process.env.ENCRYPTION_WRITE_FORMAT?.trim().toLowerCase() === "v1" ? "v1" : "legacy";
}

/**
 * Garde des scripts de re-chiffrement : ils écrivent du v1, donc rendent le retour
 * arrière impossible tant que l'écriture v1 n'est pas la norme. Lève sinon.
 */
export function assertWriteFormatV1(scriptName: string): void {
  if (getWriteFormat() !== "v1") {
    throw new Error(
      `${scriptName} refuse de tourner : ENCRYPTION_WRITE_FORMAT doit valoir "v1" (valeur actuelle : "${getWriteFormat()}"). ` +
        "Ce script écrit au format v1, que l'ancien runtime ne sait pas lire : le lancer avant que la version à écriture v1 soit stable en production empêche tout retour arrière.",
    );
  }
}

function requireContext(context: string): void {
  if (typeof context !== "string" || context.length === 0) {
    throw new Error("Contexte de chiffrement obligatoire");
  }
}

/**
 * Chiffre une chaîne en AES-256-GCM. Le contexte est obligatoire. En v1 il est
 * lié au chiffré (AAD) : `v1:iv:étiquette:chiffré` (hex). En mode `legacy`
 * (défaut), écrit l'ancien format `iv16:étiquette:chiffré`, sans AAD.
 */
export function encrypt(plaintext: string, context: string): string {
  requireContext(context);
  const key = getEncryptionKey();
  const v1 = getWriteFormat() === "v1";
  const iv = randomBytes(v1 ? IV_LENGTH : LEGACY_IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  if (v1) cipher.setAAD(Buffer.from(context, "utf8"));

  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag();

  return `${v1 ? V1_PREFIX : ""}${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted}`;
}

/**
 * Déchiffre une valeur produite par `encrypt()`. En v1 le contexte doit être
 * celui de l'écriture ; l'ancien format (sans AAD) l'ignore.
 */
export function decrypt(encryptedData: string, context: string): string {
  requireContext(context);
  const keys = getDecryptionKeys();
  let body: string;
  let ivLength: number;
  let aad: Buffer | null;
  if (isEncryptedV1(encryptedData)) {
    body = encryptedData.slice(V1_PREFIX.length);
    ivLength = IV_LENGTH;
    aad = Buffer.from(context, "utf8");
  } else if (isLegacyEncrypted(encryptedData)) {
    body = encryptedData;
    ivLength = LEGACY_IV_LENGTH;
    aad = null;
  } else {
    throw new Error("Format de données chiffrées invalide");
  }

  const [ivHex, authTagHex, ciphertext] = body.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  if (iv.length !== ivLength || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error("Format de données chiffrées invalide");
  }

  for (const key of keys) {
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
      if (aad) decipher.setAAD(aad);
      decipher.setAuthTag(authTag);
      return decipher.update(ciphertext, "hex", "utf8") + decipher.final("utf8");
    } catch {
      // essai de la clé suivante
    }
  }
  throw new Error("Format de données chiffrées invalide");
}

/**
 * Lit un secret stocké : déchiffre s'il est chiffré (v1 ou ancien format), le
 * rend tel quel s'il est encore en clair (stock non converti par
 * `scripts/encrypt-secrets-at-rest.ts`). Lève si une valeur chiffrée est illisible.
 */
export function decryptIfEncrypted(value: string, context: string): string {
  return isEncrypted(value) ? decrypt(value, context) : value;
}

/** Vrai si la valeur est chiffrée dans l'ancien format (à ré-écrire en v1). */
export function needsReencrypt(value: unknown): boolean {
  return isLegacyEncrypted(value);
}
