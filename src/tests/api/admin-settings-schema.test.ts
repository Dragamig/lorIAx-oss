/** Schéma strict du PUT /api/admin/settings (ASVS V2.2.1, V15.3.3). */
import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ writes: 0 }));

function chain(rows: unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => Promise.resolve(rows).then(r, j),
  };
  for (const m of ["from", "where", "values", "onConflictDoUpdate"]) self[m] = vi.fn(() => self);
  return self;
}

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "a", globalRole: "super_admin" })),
}));
vi.mock("@/lib/audit/log", () => ({ auditLog: vi.fn() }));
vi.mock("@/lib/email/email-configured", () => ({ isEmailConfigured: vi.fn(async () => true) }));
vi.mock("@/lib/crypto", () => ({ encrypt: (v: string) => v, decrypt: (v: string) => v }));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => chain([])),
    insert: vi.fn(() => {
      h.writes += 1;
      return chain([]);
    }),
  },
}));

const put = (body: unknown) =>
  new NextRequest("http://localhost/api/admin/settings", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

describe("PUT /api/admin/settings : schéma", () => {
  it("refuse une clé racine inconnue sans écrire", async () => {
    const { PUT } = await import("@/app/api/admin/settings/route");
    const res = await PUT(put({ license: { jwt: "x" } }));
    expect(res.status).toBe(400);
    expect(h.writes).toBe(0);
  });
  it("refuse une section de mauvais type", async () => {
    const { PUT } = await import("@/app/api/admin/settings/route");
    const res = await PUT(put({ general: "oups" }));
    expect(res.status).toBe(400);
  });
  it("accepte un corps nominal", async () => {
    const { PUT } = await import("@/app/api/admin/settings/route");
    const res = await PUT(put({ general: { appName: "X" } }));
    expect(res.status).toBe(200);
    expect(h.writes).toBe(1);
  });
});
