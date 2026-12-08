import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * TRACE (écho de requête, XST). Le runtime Fetch (undici) refuse de construire une requête
 * TRACE : le proxy Next ne peut pas la recevoir en test, et le serveur Node répond 405 de
 * lui-même. Le refus testable est celui de la couche nginx livrée dans le dépôt.
 */
describe("méthode TRACE", () => {
  it("le runtime Fetch refuse TRACE et TRACK : le proxy applicatif ne les reçoit jamais", () => {
    expect(() => new Request("http://localhost/", { method: "TRACE" })).toThrow();
    expect(() => new Request("http://localhost/", { method: "TRACK" })).toThrow();
  });

  it("la configuration nginx fournie refuse TRACE et TRACK en 405", () => {
    const conf = readFileSync(path.join(process.cwd(), "docker/nginx/nginx.conf"), "utf8");
    expect(conf).toMatch(/if \(\$request_method ~\* \^\(TRACE\|TRACK\)\$\)\s*\{\s*return 405;/);
  });
});
