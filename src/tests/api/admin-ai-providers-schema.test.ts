/**
 * Schéma strict du corps de /api/admin/ai/providers (ASVS V2.2.1, V15.3.3) :
 * champ inconnu ou type faux refusé en 400 avant toute écriture.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ writes: { count: 0 } }));

function chain(rows: unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => Promise.resolve(rows).then(r, j),
  };
  for (const m of ["from", "where", "set", "values", "orderBy", "limit", "returning"]) {
    self[m] = vi.fn(() => self);
  }
  return self;
}

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "a", globalRole: "admin" })),
}));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => "org-a") }));
vi.mock("@/lib/crypto", () => ({ encrypt: (v: string) => `enc:${v}`, decrypt: (v: string) => v }));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => chain([{ id: "p", organizationId: "org-a" }])),
    insert: vi.fn(() => {
      h.writes.count += 1;
      return chain([{ id: "n" }]);
    }),
    update: vi.fn(() => {
      h.writes.count += 1;
      return chain([]);
    }),
    delete: vi.fn(() => {
      h.writes.count += 1;
      return chain([]);
    }),
  },
}));

const ID = "33333333-3333-4333-8333-333333333333";
const req = (method: string, body: unknown) =>
  new NextRequest("http://localhost/api/admin/ai/providers", {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  h.writes.count = 0;
});

describe("/api/admin/ai/providers : schéma du corps", () => {
  it("PATCH refuse un champ inconnu (createdAt) sans écrire", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/providers/route");
    const res = await PATCH(req("PATCH", { id: ID, createdAt: "2000-01-01" }));
    expect(res.status).toBe(400);
    expect(h.writes.count).toBe(0);
  });
  it("PATCH refuse un type faux", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/providers/route");
    const res = await PATCH(req("PATCH", { id: ID, isDefault: "oui" }));
    expect(res.status).toBe(400);
  });
  it("PATCH nominal", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/providers/route");
    const res = await PATCH(req("PATCH", { id: ID, isEnabled: false }));
    expect(res.status).toBe(200);
  });
  it("POST refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/admin/ai/providers/route");
    const res = await POST(req("POST", { name: "a", displayName: "A", isDefault: true }));
    expect(res.status).toBe(400);
    expect(h.writes.count).toBe(0);
  });
  it("POST nominal", async () => {
    const { POST } = await import("@/app/api/admin/ai/providers/route");
    const res = await POST(
      req("POST", { name: "a", displayName: "A", connectorType: "mistral", apiBaseUrl: null, icon: null })
    );
    expect(res.status).toBe(201);
  });
  it("DELETE refuse un identifiant non UUID", async () => {
    const { DELETE } = await import("@/app/api/admin/ai/providers/route");
    const res = await DELETE(req("DELETE", { id: "x" }));
    expect(res.status).toBe(400);
  });
});
