import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../../../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "node_modules" || name === "__tests__") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const FORBIDDEN = [
  /from\s+["']@\/lib\/db["']/,
  /from\s+["']@\/lib\/settings\/system-settings["']/,
  /from\s+["'][^"']*cinder\/history\/store["']/,
  /from\s+["'][^"']*cinder\/history\/purge["']/,
  /from\s+["'][^"']*cinder\/history\/retention-settings["']/,
];

// Sans `import "server-only"` sur ces modules, un composant client ne doit jamais les atteindre.
describe("garde : les fichiers client n'importent pas les modules base de données de l'historique", () => {
  it("aucun fichier use client ne les importe", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const source = readFileSync(file, "utf8");
      if (!/^\s*["']use client["']/.test(source)) continue;
      if (FORBIDDEN.some((re) => re.test(source))) offenders.push(path.relative(SRC, file));
    }
    expect(offenders).toEqual([]);
  });

  it("retention-settings.ts ne réexporte pas le module partagé", () => {
    const source = readFileSync(path.resolve(__dirname, "../retention-settings.ts"), "utf8");
    expect(source).not.toMatch(/export\s*\*/);
  });
});
