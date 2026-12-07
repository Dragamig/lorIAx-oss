/**
 * Dernier recours : génère un code d'enrôlement MFA à usage unique (24 h) pour un compte,
 * quand aucun super_admin n'est enrôlé et que l'e-mail est indisponible. Même mécanisme que
 * la route admin `POST /api/admin/users/[id]/mfa/enroll-code` : le code est stocké en HMAC,
 * seul le code est affiché, sur la sortie standard.
 *
 * Usage (dans le conteneur applicatif) : npx tsx scripts/mfa-enroll-code.ts <email>
 */
export interface EnrollCodeDeps {
  findUserByEmail: (email: string) => Promise<{ id: string } | null>;
  issue: (userId: string) => Promise<{ code: string; expiresAt: Date }>;
  audit?: (userId: string) => void;
}

export type EnrollCodeResult =
  | { ok: true; code: string; expiresAt: Date }
  | { ok: false; error: string };

export async function generateEnrollCode(emailArg: string | undefined, deps: EnrollCodeDeps): Promise<EnrollCodeResult> {
  const email = (emailArg ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) return { ok: false, error: "Usage : npx tsx scripts/mfa-enroll-code.ts <email>" };
  const user = await deps.findUserByEmail(email);
  if (!user) return { ok: false, error: "Aucun compte pour cette adresse." };
  const { code, expiresAt } = await deps.issue(user.id);
  deps.audit?.(user.id);
  return { ok: true, code, expiresAt };
}

async function main(): Promise<void> {
  const { eq, sql } = await import("drizzle-orm");
  const { db, pool } = await import("../src/lib/db");
  const { users } = await import("../src/lib/db/schema");
  const { issueAdminEnrollmentCode } = await import("../src/lib/auth/mfa/enroll-proof");
  const { auditSecurity } = await import("../src/lib/audit/security-events");
  try {
    const res = await generateEnrollCode(process.argv[2], {
      findUserByEmail: async (email) => {
        const [row] = await db.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, email)).limit(1);
        return row ?? null;
      },
      issue: issueAdminEnrollmentCode,
      audit: (userId) => auditSecurity("mfa_enroll_code_issued", { userId, result: "success", details: { via: "cli" } }),
    });
    if (!res.ok) {
      console.error(res.error);
      process.exitCode = 1;
      return;
    }
    console.error(`Code d'enrôlement MFA (usage unique, valable jusqu'au ${res.expiresAt.toISOString()}) :`);
    console.log(res.code);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error("Erreur mfa-enroll-code :", e?.message ?? e);
    process.exit(1);
  });
}
