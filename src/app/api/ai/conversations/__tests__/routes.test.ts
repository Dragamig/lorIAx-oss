import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const ID = "11111111-1111-4111-8111-111111111111";
const h = vi.hoisted(() => ({
  session: true,
  rate: true,
  vanish: false,
  owned: new Set<string>(),
  list: vi.fn(async (_a: unknown) => [] as unknown[]),
  rename: vi.fn(async (_a: unknown) => true),
  del: vi.fn(async (_a: unknown) => true),
}));

vi.mock("@/lib/ai/proposals/route-utils", async (orig) => {
  const real = await orig<typeof import("@/lib/ai/proposals/route-utils")>();
  const { OrgScopeError } = await import("@/lib/auth/require-org-scoped");
  return {
    ...real,
    sessionScope: async () => {
      if (!h.session) {
        throw new OrgScopeError(NextResponse.json({ error: "Non authentifié" }, { status: 401 }), "unauthenticated");
      }
      return { user: { id: "u1" }, orgId: "o1" };
    },
  };
});
vi.mock("@/lib/auth/require-org-scoped", () => {
  class OrgScopeError extends Error {
    constructor(public readonly response: Response, public readonly reason: string) {
      super(reason);
    }
  }
  return { OrgScopeError, requireOrgScoped: vi.fn() };
});
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimitAsync: async () => ({ success: h.rate }),
  RATE_LIMITS: { search: {} },
}));
vi.mock("@/lib/ai/cinder/history/store", () => ({
  listConversations: (a: unknown) => h.list(a),
  getOwnConversation: async (a: { id: string }) => {
    if (!h.owned.has(a.id)) return null;
    const row = { id: a.id, title: "Titre" };
    if (h.vanish) h.owned.delete(a.id);
    return row;
  },
  loadMessages: async () => h.vanish ? [] : [{ id: "m1", role: "user", parts: [{ type: "text", text: "a" }], metadata: { status: "complete" } }],
  renameConversation: (a: unknown) => h.rename(a),
  deleteConversation: (a: unknown) => h.del(a),
}));

import { GET as list } from "../route";
import { GET, PATCH, DELETE } from "../[id]/route";

const req = (url: string, init?: RequestInit) => new NextRequest(`http://x${url}`, init as never);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (id: string, body: unknown) =>
  PATCH(req(`/api/ai/conversations/${id}`, { method: "PATCH", body: JSON.stringify(body) }), ctx(id));

beforeEach(() => {
  h.session = true;
  h.rate = true;
  h.vanish = false;
  h.owned = new Set([ID]);
  vi.clearAllMocks();
  h.del.mockResolvedValue(true);
  h.rename.mockResolvedValue(true);
});

describe("conversations routes", () => {
  it("401 sans session", async () => {
    h.session = false;
    expect((await list(req("/api/ai/conversations"))).status).toBe(401);
    expect((await GET(req("/x"), ctx(ID))).status).toBe(401);
  });

  it("id non UUID : 404", async () => {
    expect((await GET(req("/x"), ctx("abc"))).status).toBe(404);
    expect((await patch("abc", { title: "a" })).status).toBe(404);
    expect((await DELETE(req("/x", { method: "DELETE" }), ctx("abc"))).status).toBe(404);
  });

  it("conversation étrangère ou absente : 404 identique, aucune écriture", async () => {
    const other = "22222222-2222-4222-8222-222222222222";
    h.del.mockResolvedValue(false);
    const r = [
      await GET(req("/x"), ctx(other)),
      await patch(other, { title: "a" }),
      await DELETE(req("/x", { method: "DELETE" }), ctx(other)),
    ];
    for (const x of r) {
      expect(x.status).toBe(404);
      expect(await x.json()).toEqual({ error: "Introuvable" });
    }
    expect(h.rename).not.toHaveBeenCalled();
  });

  it("GET renvoie messages avec metadata.status", async () => {
    const r = await GET(req("/x"), ctx(ID));
    const j = await r.json();
    expect(j.id).toBe(ID);
    expect(j.messages[0].metadata).toEqual({ status: "complete" });
  });

  it("PATCH : titre vide ou de 61 caractères : 400 ; normalisé sinon", async () => {
    expect((await patch(ID, { title: "   " })).status).toBe(400);
    expect((await patch(ID, { title: "a".repeat(61) })).status).toBe(400);
    expect((await patch(ID, {})).status).toBe(400);
    expect(h.rename).not.toHaveBeenCalled();
    const ok = await patch(ID, { title: "  un   titre " });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ id: ID, title: "un titre" });
    expect((await patch(ID, { title: "a".repeat(60) })).status).toBe(200);
  });

  it("DELETE : ok", async () => {
    const r = await DELETE(req("/x", { method: "DELETE" }), ctx(ID));
    expect(await r.json()).toEqual({ ok: true });
  });

  it("liste filtrée par q, coupé à 100", async () => {
    h.list.mockResolvedValue([{ id: ID, title: "T", createdAt: new Date(), lastMessageAt: new Date("2026-01-01T00:00:00Z") }]);
    const r = await list(req(`/api/ai/conversations?q=${"b".repeat(150)}`));
    const j = await r.json();
    expect(j.conversations).toEqual([{ id: ID, title: "T", lastMessageAt: "2026-01-01T00:00:00.000Z" }]);
    expect(h.list).toHaveBeenCalledWith({ orgId: "o1", userId: "u1", q: "b".repeat(100) });
  });

  it("401 sur PATCH et DELETE", async () => {
    h.session = false;
    expect((await patch(ID, { title: "a" })).status).toBe(401);
    expect((await DELETE(req("/x", { method: "DELETE" }), ctx(ID))).status).toBe(401);
  });

  it("429 quand le quota est dépassé", async () => {
    h.rate = false;
    expect((await list(req("/api/ai/conversations"))).status).toBe(429);
    expect((await GET(req("/x"), ctx(ID))).status).toBe(429);
    expect((await patch(ID, { title: "a" })).status).toBe(429);
    expect((await DELETE(req("/x", { method: "DELETE" }), ctx(ID))).status).toBe(429);
    expect(h.del).not.toHaveBeenCalled();
  });

  it("GET : conversation disparue pendant la lecture : 404", async () => {
    h.vanish = true;
    const r = await GET(req("/x"), ctx(ID));
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: "Introuvable" });
  });

  it("PATCH : titre nettoyé des caractères de contrôle, bidi et largeur nulle", async () => {
    const a = await patch(ID, { title: "\u0000ab\u202Ec\u200Bd" });
    expect(a.status).toBe(200);
    expect(await a.json()).toEqual({ id: ID, title: "abcd" });
    expect((await patch(ID, { title: "\u200B\u2060\uFEFF" })).status).toBe(400);
    expect((await patch(ID, { title: "\u0000" })).status).toBe(400);
    const emoji = "😀".repeat(60);
    const e = await patch(ID, { title: emoji });
    expect(e.status).toBe(200);
    expect((await e.json()).title).toBe(emoji);
    expect((await patch(ID, { title: "😀".repeat(61) })).status).toBe(400);
  });
});
