/**
 * Balayage statique (ASVS V14.2.x, V13.3.x) : aucune route `admin/*` ni `v1/*` ne
 * renvoie un `.returning()` brut d'une table portant une colonne secrète. La
 * projection doit être explicite, afin qu'une colonne chiffrée (clé de
 * fournisseur, secret de webhook, hachage) ne sorte jamais par la réponse.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const SENSITIVE_TABLES = [
  "aiProviders",
  "imageProviders",
  "users",
  "webhooks",
  "apiKeys",
  "passwordResetTokens",
  "emailVerificationTokens",
  "externalDatabaseMappings",
  "mailAccounts",
  "mfaFactors",
  "tallyConnections",
];

const ROOTS = ["src/app/api/admin", "src/app/api/v1"];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

/** Retourne les tables visées par chaque `.returning()` sans argument du texte. */
function bareReturningTables(source: string): string[] {
  const found: string[] = [];
  const re = /\.returning\(\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const before = source.slice(Math.max(0, m.index - 3000), m.index);
    const stmts = [...before.matchAll(/\.(?:insert|update|delete)\(\s*(\w+)\s*\)/g)];
    const last = stmts.at(-1);
    if (last) found.push(last[1]);
  }
  return found;
}

describe("balayage des .returning() bruts", () => {
  it("détecte un .returning() brut sur une table sensible (garde du test)", () => {
    const bad = "const [p] = await db.insert(aiProviders).values({}).returning();";
    expect(bareReturningTables(bad)).toEqual(["aiProviders"]);
    expect(bareReturningTables("db.insert(aiProviders).values({}).returning({ id: x })")).toEqual([]);
  });

  it("aucune route admin/* ou v1/* ne renvoie une table à colonne secrète en entier", () => {
    const offenders: string[] = [];
    for (const root of ROOTS) {
      for (const file of walk(root)) {
        const tables = bareReturningTables(readFileSync(file, "utf8"));
        for (const t of tables) {
          if (SENSITIVE_TABLES.includes(t)) offenders.push(`${file} : ${t}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
