import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const appDb = { marker: "app" };
vi.mock("@/lib/db", () => ({ db: appDb }));
const poolCtor = vi.fn();
vi.mock("pg", () => ({ Pool: function Pool(opts: unknown) { poolCtor(opts); } }));
vi.mock("drizzle-orm/node-postgres", () => ({ drizzle: () => ({ marker: "ddl" }) }));

const saved = { ...process.env };

describe("getDdlDb", () => {
  beforeEach(() => {
    vi.resetModules();
    poolCtor.mockClear();
    process.env.DATABASE_URL = "postgresql://loriax_app:a@pgbouncer:6432/loriax";
    delete process.env.MIGRATION_DATABASE_URL;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("reuses the application pool when no migration URL is set", async () => {
    const { getDdlDb } = await import("./ddl");
    expect(getDdlDb()).toBe(appDb);
    expect(poolCtor).not.toHaveBeenCalled();
  });

  it("opens a dedicated pool on MIGRATION_DATABASE_URL, once", async () => {
    process.env.MIGRATION_DATABASE_URL = "postgresql://loriax_migrator:m@postgres:5432/loriax";
    const { getDdlDb } = await import("./ddl");
    const first = getDdlDb();
    expect(first).toEqual({ marker: "ddl" });
    expect(getDdlDb()).toBe(first);
    expect(poolCtor).toHaveBeenCalledTimes(1);
    expect(poolCtor.mock.calls[0][0]).toMatchObject({
      connectionString: process.env.MIGRATION_DATABASE_URL,
    });
  });
});
