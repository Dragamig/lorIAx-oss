/**
 * Re-chiffrement progressif des secrets : réécrit au format `v1:` les valeurs
 * encore dans l'ancien format (`iv16:étiquette:chiffré`), et, après une rotation
 * de `ENCRYPTION_KEY`, ré-écrit sous la clé courante les valeurs chiffrées par une
 * clé de `ENCRYPTION_KEYS_PREVIOUS`.
 *
 * Refuse de tourner tant que ENCRYPTION_WRITE_FORMAT ne vaut pas v1 (voir politique).
 * Usage : npx tsx --env-file=.env.local scripts/reencrypt-secrets.ts [--apply]
 * Sans --apply : simulation (aucune écriture). Idempotent : une valeur déjà en v1
 * sous la clé courante n'est pas touchée. Une valeur illisible est signalée et laissée en place.
 * Chaque écriture est conditionnée à l'ancienne valeur (compare-and-swap, comme
 * encrypt-secrets-at-rest.ts) : une ligne modifiée entre la lecture et l'écriture
 * est sautée, signalée, et le script sort en code 3 (relancer).
 * Sauvegarder la base avant --apply.
 */
import { sql } from "drizzle-orm";
import { db } from "../src/lib/db";
import { encrypt, decrypt, assertWriteFormatV1 } from "../src/lib/crypto";
import { isEncrypted, isEncryptedV1, secretContext, settingSecretContext } from "../src/lib/crypto-format";

const APPLY = process.argv.includes("--apply");

let formatOk = true;
try {
  assertWriteFormatV1("reencrypt-secrets.ts");
} catch (err) {
  formatOk = false;
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

/** Colonnes texte chiffrées : table, clé primaire, colonne. */
const COLUMNS = [
  { table: "ai_providers", pk: "id", column: "api_key_enc" },
  { table: "image_providers", pk: "id", column: "api_key_enc" },
  { table: "external_database_mappings", pk: "id", column: "credentials_enc" },
  { table: "mfa_factors", pk: "id", column: "secret_encrypted" },
  { table: "mail_accounts", pk: "id", column: "password_enc" },
  { table: "tally_connections", pk: "organization_id", column: "api_key_encrypted" },
  { table: "webhooks", pk: "id", column: "secret" },
];

/** Champs chiffrés dans les valeurs JSON de system_settings. */
const SETTINGS = [
  { key: "ldap", fields: ["ldapBindPassword"] },
  { key: "email", fields: ["smtpPassword", "resendApiKey"] },
  { key: "smtp", fields: ["smtpPassword"] },
  { key: "backup_s3", fields: ["s3BackupSecretKey"] },
  { key: "livekit", fields: ["livekitApiKey", "livekitApiSecret"] },
];

const stats = { rewritten: 0, unchanged: 0, unreadable: 0, skipped: 0 };

/** Nouvelle valeur si une réécriture est utile, sinon null. */
function rewrite(label: string, value: string, context: string): string | null {
  if (!isEncrypted(value)) return null; // clair ou vide : voir migrate-encrypt-secrets.ts
  let clear: string;
  try {
    clear = decrypt(value, context);
  } catch {
    stats.unreadable++;
    console.warn(`  ! illisible : ${label}`);
    return null;
  }
  const next = encrypt(clear, context);
  // Clé courante déjà utilisée ET format v1 : rien à faire.
  if (isEncryptedV1(value)) {
    try {
      const probe = decryptWithCurrentKeyOnly(value, context);
      if (probe) {
        stats.unchanged++;
        return null;
      }
    } catch {
      /* chiffré par une ancienne clé : réécrire */
    }
  }
  stats.rewritten++;
  console.log(`  ${APPLY ? "réécrit" : "à réécrire"} : ${label}`);
  return next;
}

function decryptWithCurrentKeyOnly(value: string, context: string): boolean {
  const saved = process.env.ENCRYPTION_KEYS_PREVIOUS;
  delete process.env.ENCRYPTION_KEYS_PREVIOUS;
  try {
    decrypt(value, context);
    return true;
  } finally {
    if (saved !== undefined) process.env.ENCRYPTION_KEYS_PREVIOUS = saved;
  }
}

/** Écriture sans effet (0 ligne) : la valeur a changé depuis la lecture. */
function noteSkipped(res: unknown, label: string) {
  const count = (res as { rowCount?: number | null } | undefined)?.rowCount;
  if (count === 0) {
    stats.skipped++;
    console.warn(`  ! modifié entre-temps, non réécrit (relancer) : ${label}`);
  }
}

async function run() {
  console.log(APPLY ? "Mode --apply" : "Simulation (ajouter --apply pour écrire)");

  for (const { table, pk, column } of COLUMNS) {
    const { rows } = (await db.execute(
      sql`SELECT ${sql.identifier(pk)} AS pk, ${sql.identifier(column)} AS val FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} IS NOT NULL`
    )) as unknown as { rows: Array<{ pk: string; val: string }> };
    for (const row of rows) {
      const next = rewrite(`${table}.${column}[${row.pk}]`, row.val, secretContext(table, column, row.pk));
      if (next && APPLY) {
        const res = await db.execute(
          sql`UPDATE ${sql.identifier(table)} SET ${sql.identifier(column)} = ${next} WHERE ${sql.identifier(pk)} = ${row.pk} AND ${sql.identifier(column)} = ${row.val}`
        );
        noteSkipped(res, `${table}.${column}[${row.pk}]`);
      }
    }
  }

  for (const { key, fields } of SETTINGS) {
    const { rows } = (await db.execute(
      sql`SELECT value FROM system_settings WHERE key = ${key}`
    )) as unknown as { rows: Array<{ value: Record<string, unknown> | null }> };
    const value = rows[0]?.value;
    if (!value || typeof value !== "object") continue;
    const copy: Record<string, unknown> = { ...value };
    let changed = false;
    for (const field of fields) {
      const v = copy[field];
      if (typeof v !== "string" || !v) continue;
      const next = rewrite(`system_settings.${key}.${field}`, v, settingSecretContext(key, field));
      if (next) {
        copy[field] = next;
        changed = true;
      }
    }
    if (changed && APPLY) {
      const res = await db.execute(
        sql`UPDATE system_settings SET value = ${JSON.stringify(copy)}::jsonb, updated_at = now() WHERE key = ${key} AND value = ${JSON.stringify(value)}::jsonb`
      );
      noteSkipped(res, `system_settings.${key}`);
    }
  }

  console.log(
    `\nRéécrits : ${stats.rewritten}, déjà à jour : ${stats.unchanged}, illisibles : ${stats.unreadable}, sautés : ${stats.skipped}`
  );
  process.exit(stats.unreadable > 0 ? 2 : stats.skipped > 0 ? 3 : 0);
}

if (formatOk) run().catch((err) => {
  console.error("Erreur :", err);
  process.exit(1);
});
