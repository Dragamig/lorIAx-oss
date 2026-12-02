import { describe, it, expect } from "vitest";
import { buildSync } from "esbuild";
import path from "node:path";

/**
 * Garde de démarrage : le serveur personnalisé (server.ts) est bundlé par
 * esbuild et ses modules locaux s'exécutent AVANT `next()`, qui installe
 * globalThis.AsyncLocalStorage. Un import statique de next/headers,
 * next/server ou next/cache dans ce graphe fige un FakeAsyncLocalStorage et
 * fait planter le serveur au démarrage (incident app-v1.239.0).
 */
// next/server et next/cache sont atteints statiquement de longue date
// (license/api-guard, get-license-for-client) sans effet au démarrage : seul
// next/headers (et les modules d'async storage) fige un faux AsyncLocalStorage.
const FORBIDDEN = /^next\/(headers(\/|$)|dist\/server\/app-render\/.*async-storage)/;

describe("graphe d'import de server.ts", () => {
  it("n'atteint statiquement pas next/headers ni les async storages Next", () => {
    const root = path.resolve(__dirname, "../..");
    const result = buildSync({
      entryPoints: [path.join(root, "server.ts")],
      bundle: true,
      platform: "node",
      target: "node22",
      packages: "external",
      alias: { "server-only": path.join(root, "esbuild-stubs/server-only.js") },
      tsconfig: path.join(root, "tsconfig.json"),
      metafile: true,
      write: false,
      logLevel: "silent",
    });

    const offenders: string[] = [];
    for (const [file, meta] of Object.entries(result.metafile!.inputs)) {
      for (const imp of meta.imports) {
        if (imp.external && !imp.kind.startsWith("dynamic") && FORBIDDEN.test(imp.path)) {
          offenders.push(`${file} -> ${imp.path}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
