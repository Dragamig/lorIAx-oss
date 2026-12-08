import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * server.ts tourne hors du runtime Next : tout import STATIQUE, direct ou transitif, de
 * `next/headers` (ou de `next/server` côté requête) y casse le démarrage. Les imports
 * dynamiques `import()` sont admis.
 */
const ROOT = process.cwd();
const EXTS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

function resolveLocal(spec: string, from: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(ROOT, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null;
  for (const e of EXTS) {
    const p = base + e;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^"'`;]*?\sfrom\s+)?["']([^"']+)["']/gm;

function walk(entry: string): { hits: { file: string; chain: string[] }[]; visited: number } {
  const seen = new Set<string>();
  const hits: { file: string; chain: string[] }[] = [];
  const visit = (file: string, chain: string[]) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(STATIC_IMPORT)) {
      const spec = m[1];
      if (spec === "next/headers") hits.push({ file, chain: [...chain, file] });
      const next = resolveLocal(spec, file);
      if (next) visit(next, [...chain, file]);
    }
  };
  visit(entry, []);
  return { hits, visited: seen.size };
}

describe("server.ts n'atteint jamais next/headers de façon statique", () => {
  it("aucun chemin d'imports statiques de server.ts vers next/headers", () => {
    const { hits, visited } = walk(join(ROOT, "server.ts"));
    expect(visited).toBeGreaterThan(20); // le parcours suit bien les imports
    expect(hits.map((h) => h.chain.map((f) => f.replace(ROOT + "/", "")).join(" > "))).toEqual([]);
  });
});
