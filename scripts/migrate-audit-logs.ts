/**
 * Structure de `audit_logs` et fonction de purge (migration 0087, ASVS V16.2.1, V16.4.2).
 * Tourne APRES `drizzle-kit push` (qui ajoute deja les colonnes et l'index) : ce script joue le
 * fichier 0087, seul moyen d'installer la fonction `audit_logs_purge` (push ne cree pas les
 * fonctions), puis accorde l'execution au role applicatif (`APP_DB_USER`, repli `loriax`) quand
 * il existe et differe du role courant. Le REVOKE de UPDATE/DELETE reste une action manuelle
 * (voir docs/securite/journalisation.md). Idempotent. Hors transaction pour la verification
 * de table, une transaction pour le fichier.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";

export function readAuditLogsSql(): string {
  return readFileSync(join(__dirname, "..", "src", "lib", "db", "migrations", "0087_audit_logs_structure.sql"), "utf8");
}

export async function ensureAuditLogsStructure(
  connectionString = process.env.DATABASE_URL,
  appRole = process.env.APP_DB_USER?.trim() || "loriax",
): Promise<{ applied: true; granted: boolean } | null> {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  try {
    const { rows: present } = await client.query("SELECT to_regclass('public.audit_logs') IS NOT NULL AS present");
    if (present[0]?.present !== true) return null;
    await client.query("BEGIN");
    try {
      await client.query(readAuditLogsSql());
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
    const { rows } = await client.query<{ grant_to: string | null }>(
      "SELECT rolname AS grant_to FROM pg_roles WHERE rolname = $1 AND rolname <> current_user",
      [appRole],
    );
    const target = rows[0]?.grant_to ?? null;
    if (target) {
      const quoted = (await client.query<{ q: string }>("SELECT quote_ident($1) AS q", [target])).rows[0].q;
      await client.query(`GRANT EXECUTE ON FUNCTION audit_logs_purge(integer, integer) TO ${quoted}`);
    }
    console.log(`✓ audit_logs : colonnes et fonction de purge en place${target ? ` (exécution accordée à ${target})` : ""}`);
    return { applied: true, granted: target !== null };
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  ensureAuditLogsStructure().catch((e) => {
    console.error("Erreur migrate-audit-logs :", e?.message ?? e);
    process.exit(1);
  });
}
