/**
 * V6.2.4 : tout chemin qui hache un mot de passe choisi par l'utilisateur doit
 * passer par validateNewPassword (longueur et liste des mots de passe courants).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

// Hachages de secrets aléatoires, jamais d'un mot de passe saisi.
const RANDOM_SECRET_FILES = ["src/app/api/admin/users/route.ts"];

describe("politique de mot de passe : inventaire des routes", () => {
  const files = walk(join(process.cwd(), "src/app/api")).filter((f) => /bcrypt\.hash\(|hashPassword\(/.test(readFileSync(f, "utf8")));

  it("trouve les routes qui hachent un mot de passe", () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });

  for (const f of files) {
    const rel = f.slice(process.cwd().length + 1);
    if (RANDOM_SECRET_FILES.includes(rel)) continue;
    it(`${rel} appelle validateNewPassword`, () => {
      expect(readFileSync(f, "utf8")).toContain("validateNewPassword(");
    });
  }
});
