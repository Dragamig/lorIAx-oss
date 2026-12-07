/**
 * Item 30 (ASVS L2, V13.3.1) : met au repos les secrets encore en clair.
 *  - `webhooks.secret` et les champs LiveKit de `system_settings.livekit` sont
 *    chiffrés au format `v1:` (module `src/lib/crypto.ts`) ;
 *  - le jeton d'amorçage `system_settings.setup_bootstrap_token` stocké en clair
 *    (`{ token }`) est remplacé par son haché SHA-256 (`{ tokenHash }`).
 *
 * Refuse de tourner tant que ENCRYPTION_WRITE_FORMAT ne vaut pas v1.
 * Usage : npx tsx --env-file=.env.local scripts/encrypt-secrets-at-rest.ts [--apply]
 * Sans --apply : simulation, aucune écriture. Idempotent : une valeur déjà
 * chiffrée ou hachée n'est pas touchée. Chaque écriture est conditionnée à
 * l'ancienne valeur (compare-and-swap), donc sûre face à une modification
 * concurrente. Sauvegarder la base avant --apply. Le code lit les deux formes :
 * ce script peut être lancé après le déploiement, sans coupure.
 */
import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "../src/lib/db";
import { encrypt, assertWriteFormatV1 } from "../src/lib/crypto";
import { isEncrypted, secretContext, settingSecretContext } from "../src/lib/crypto-format";

const APPLY = process.argv.includes("--apply");

let formatOk = true;
try {
  assertWriteFormatV1("encrypt-secrets-at-rest.ts");
} catch (err) {
  formatOk = false;
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
const stats = { converted: 0, alreadyDone: 0 };

const LIVEKIT_FIELDS = ["livekitApiKey", "livekitApiSecret"];

async function webhookSecrets() {
  const { rows } = (await db.execute(
    sql`SELECT id, secret FROM webhooks WHERE secret IS NOT NULL AND secret <> ''`
  )) as unknown as { rows: Array<{ id: string; secret: string }> };
  for (const row of rows) {
    if (isEncrypted(row.secret)) {
      stats.alreadyDone++;
      continue;
    }
    stats.converted++;
    console.log(`  ${APPLY ? "chiffré" : "à chiffrer"} : webhooks.secret[${row.id}]`);
    if (APPLY) {
      await db.execute(
        sql`UPDATE webhooks SET secret = ${encrypt(row.secret, secretContext("webhooks", "secret", row.id))} WHERE id = ${row.id} AND secret = ${row.secret}`
      );
    }
  }
}

async function livekitFields() {
  const { rows } = (await db.execute(
    sql`SELECT value FROM system_settings WHERE key = 'livekit'`
  )) as unknown as { rows: Array<{ value: Record<string, unknown> | null }> };
  const value = rows[0]?.value;
  if (!value || typeof value !== "object") return;
  const copy: Record<string, unknown> = { ...value };
  let changed = false;
  for (const field of LIVEKIT_FIELDS) {
    const v = copy[field];
    if (typeof v !== "string" || !v) continue;
    if (isEncrypted(v)) {
      stats.alreadyDone++;
      continue;
    }
    copy[field] = encrypt(v, settingSecretContext("livekit", field));
    changed = true;
    stats.converted++;
    console.log(`  ${APPLY ? "chiffré" : "à chiffrer"} : system_settings.livekit.${field}`);
  }
  if (changed && APPLY) {
    await db.execute(
      sql`UPDATE system_settings SET value = ${JSON.stringify(copy)}::jsonb, updated_at = now()
          WHERE key = 'livekit' AND value = ${JSON.stringify(value)}::jsonb`
    );
  }
}

async function bootstrapToken() {
  const { rows } = (await db.execute(
    sql`SELECT value FROM system_settings WHERE key = 'setup_bootstrap_token'`
  )) as unknown as { rows: Array<{ value: Record<string, unknown> | null }> };
  const value = rows[0]?.value;
  if (!value || typeof value !== "object") return;
  if (typeof value.token !== "string" || !value.token) {
    stats.alreadyDone++;
    return;
  }
  const next = {
    tokenHash: createHash("sha256").update(value.token, "utf8").digest("hex"),
    consumedAt: value.consumedAt ?? null,
  };
  stats.converted++;
  console.log(`  ${APPLY ? "haché" : "à hacher"} : system_settings.setup_bootstrap_token`);
  if (APPLY) {
    await db.execute(
      sql`UPDATE system_settings SET value = ${JSON.stringify(next)}::jsonb, updated_at = now()
          WHERE key = 'setup_bootstrap_token' AND value = ${JSON.stringify(value)}::jsonb`
    );
  }
}

async function run() {
  console.log(APPLY ? "Mode --apply" : "Simulation (ajouter --apply pour écrire)");
  await webhookSecrets();
  await livekitFields();
  await bootstrapToken();
  console.log(`\nConvertis : ${stats.converted}, déjà à jour : ${stats.alreadyDone}`);
  process.exit(0);
}

if (formatOk) run().catch((err) => {
  console.error("Erreur :", err);
  process.exit(1);
});
