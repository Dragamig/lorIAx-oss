/**
 * I1 : encrypt-secrets-at-rest.ts écrit du v1, donc refuse de tourner tant que
 * ENCRYPTION_WRITE_FORMAT ne vaut pas v1. I3 : les valeurs portent leur contexte.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const h = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("../src/lib/db", () => ({ db: { execute: h.execute } }));

const KEY = Buffer.alloc(32, 7).toString("base64");
const dialect = new PgDialect();

async function lancer(apply = true) {
  vi.resetModules();
  const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  process.argv = ["node", "encrypt-secrets-at-rest.ts", ...(apply ? ["--apply"] : [])];
  await import("./encrypt-secrets-at-rest");
  await vi.waitFor(() => expect(exit).toHaveBeenCalled());
  const code = exit.mock.calls[0][0];
  exit.mockRestore();
  return code;
}

beforeEach(() => {
  process.env.ENCRYPTION_KEY = KEY;
  delete process.env.ENCRYPTION_KEYS_PREVIOUS;
  h.execute.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ENCRYPTION_WRITE_FORMAT;
});

describe("encrypt-secrets-at-rest : mode d'écriture", () => {
  it("refuse de tourner en mode legacy (défaut), sans toucher la base", async () => {
    delete process.env.ENCRYPTION_WRITE_FORMAT;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await lancer()).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("ENCRYPTION_WRITE_FORMAT"));
    expect(h.execute).not.toHaveBeenCalled();
  });

  it("en mode v1 : chiffre le secret de webhook avec son contexte (table, colonne, id)", async () => {
    process.env.ENCRYPTION_WRITE_FORMAT = "v1";
    const ecritures: { params: unknown[] }[] = [];
    h.execute.mockImplementation(async (q: unknown) => {
      const r = dialect.sqlToQuery(q as never);
      if (/^UPDATE webhooks/i.test(r.sql)) {
        ecritures.push(r);
        return { rowCount: 1 };
      }
      if (/FROM webhooks/.test(r.sql)) return { rows: [{ id: "w1", secret: "clair-hex" }] };
      return { rows: [] };
    });
    expect(await lancer()).toBe(0);
    const stocke = ecritures[0].params[0] as string;
    expect(stocke.startsWith("v1:")).toBe(true);
    const { decrypt } = await import("../src/lib/crypto");
    expect(decrypt(stocke, "webhooks.secret:w1")).toBe("clair-hex");
    expect(() => decrypt(stocke, "webhooks.secret:w2")).toThrow();
  });
});
