/**
 * Relecture 5 I5 : reencrypt-secrets.ts écrit en compare-and-swap, y compris
 * pour le JSON de system_settings, et signale les lignes modifiées entre-temps.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const h = vi.hoisted(() => ({
  execute: vi.fn(),
}));

vi.mock("../src/lib/db", () => ({ db: { execute: h.execute } }));

const KEY = Buffer.alloc(32, 7).toString("base64");
const dialect = new PgDialect();

async function lancer(apply = true) {
  vi.resetModules();
  const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  process.argv = ["node", "reencrypt-secrets.ts", ...(apply ? ["--apply"] : [])];
  await import("./reencrypt-secrets");
  await vi.waitFor(() => expect(exit).toHaveBeenCalled());
  const code = exit.mock.calls[0][0];
  exit.mockRestore();
  return code;
}

beforeEach(() => {
  process.env.ENCRYPTION_KEY = KEY;
  process.env.ENCRYPTION_WRITE_FORMAT = "v1";
  delete process.env.ENCRYPTION_KEYS_PREVIOUS;
  h.execute.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ENCRYPTION_WRITE_FORMAT;
});

/** Valeur au format hérité (iv16:étiquette:chiffré), donc à réécrire. */
async function ancienFormat(clair: string) {
  const { createCipheriv } = await import("crypto");
  const iv = Buffer.alloc(16, 1);
  const c = createCipheriv("aes-256-gcm", Buffer.from(KEY, "base64"), iv);
  const enc = Buffer.concat([c.update(clair, "utf8"), c.final()]);
  return `${iv.toString("hex")}:${c.getAuthTag().toString("hex")}:${enc.toString("hex")}`;
}

function rendre(q: unknown) {
  return dialect.sqlToQuery(q as never);
}

describe("reencrypt-secrets : compare-and-swap", () => {
  it("les UPDATE sont conditionnés à l'ancienne valeur, colonne et JSON", async () => {
    const ancienne = await ancienFormat("mon-secret");
    const jsonAncien = { smtpPassword: await ancienFormat("smtp"), from: "a@b.c" };
    const ecritures: { sql: string; params: unknown[] }[] = [];
    h.execute.mockImplementation(async (q: unknown) => {
      const r = rendre(q);
      if (/^UPDATE/i.test(r.sql)) {
        ecritures.push(r);
        return { rowCount: 1 };
      }
      if (/FROM "webhooks"/.test(r.sql)) return { rows: [{ pk: "w1", val: ancienne }] };
      if (/FROM system_settings/.test(r.sql) && r.params[0] === "email") return { rows: [{ value: jsonAncien }] };
      return { rows: [] };
    });
    const code = await lancer();
    expect(code).toBe(0);

    const col = ecritures.find((e) => /"webhooks"/.test(e.sql))!;
    expect(col.sql).toMatch(/WHERE "id" = \$\d+ AND "secret" = \$\d+/);
    expect(col.params).toContain(ancienne);

    const json = ecritures.find((e) => /system_settings/.test(e.sql))!;
    expect(json.sql).toMatch(/AND value = \$\d+::jsonb/);
    expect(json.params).toContain(JSON.stringify(jsonAncien));
  });

  it("ligne modifiée entre-temps (0 ligne écrite) : signalée et sortie non nulle", async () => {
    const ancienne = await ancienFormat("mon-secret");
    h.execute.mockImplementation(async (q: unknown) => {
      const r = rendre(q);
      if (/^UPDATE/i.test(r.sql)) return { rowCount: 0 };
      if (/FROM "webhooks"/.test(r.sql)) return { rows: [{ pk: "w1", val: ancienne }] };
      return { rows: [] };
    });
    const code = await lancer();
    expect(code).toBe(3);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("modifié entre-temps"));
  });

  it("simulation : aucune écriture", async () => {
    const ancienne = await ancienFormat("mon-secret");
    h.execute.mockImplementation(async (q: unknown) => {
      const r = rendre(q);
      if (/^UPDATE/i.test(r.sql)) throw new Error("écriture en simulation");
      if (/FROM "webhooks"/.test(r.sql)) return { rows: [{ pk: "w1", val: ancienne }] };
      return { rows: [] };
    });
    expect(await lancer(false)).toBe(0);
  });
});

describe("reencrypt-secrets : garde du format d'écriture (I1)", () => {
  it("refuse de tourner sans ENCRYPTION_WRITE_FORMAT=v1, avec un message clair, sans toucher la base", async () => {
    delete process.env.ENCRYPTION_WRITE_FORMAT;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await lancer()).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("ENCRYPTION_WRITE_FORMAT"));
    expect(h.execute).not.toHaveBeenCalled();
  });
});
