import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const U = "00000011-0000-4000-8000-000000000011";
const S1 = "00000022-0000-4000-8000-000000000022";
const S2 = "00000033-0000-4000-8000-000000000033";
const state = vi.hoisted(() => ({ user: null as null | { id: string; sid?: string } }));
const store = vi.hoisted(() => ({
  listUserAuthSessions: vi.fn(),
  revokeOwnAuthSession: vi.fn(),
}));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => state.user }));
vi.mock("@/lib/auth/session-store", () => store);
vi.mock("@/lib/audit/security-events", () => ({ auditSecurity: vi.fn() }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { GET, DELETE } from "@/app/api/auth/sessions/route";

const del = (id: string) => new NextRequest("http://x/api/auth/sessions", { method: "DELETE", body: JSON.stringify({ id }) });

beforeEach(() => {
  state.user = { id: U, sid: S1 };
  store.listUserAuthSessions.mockReset();
  store.revokeOwnAuthSession.mockReset();
});

describe("/api/auth/sessions", () => {
  it("GET sans session : 401", async () => {
    state.user = null;
    expect((await GET()).status).toBe(401);
  });
  it("GET marque la session courante et tronque l'adresse", async () => {
    store.listUserAuthSessions.mockResolvedValue([
      { id: S1, userAgent: "Firefox", ipHint: "1.2.3.x", createdAt: new Date(), lastSeenAt: new Date() },
      { id: S2, userAgent: "Chrome", ipHint: null, createdAt: new Date(), lastSeenAt: new Date() },
    ]);
    const body = await (await GET()).json();
    expect(store.listUserAuthSessions).toHaveBeenCalledWith(U);
    expect(body.sessions.map((s: { current: boolean }) => s.current)).toEqual([true, false]);
    expect(body.sessions[0].ip).toBe("1.2.3.x");
  });
  it("DELETE sans session : 401", async () => {
    state.user = null;
    expect((await DELETE(del(S2))).status).toBe(401);
  });
  it("DELETE d'une session d'un autre compte : 404 (seulement les siennes)", async () => {
    store.revokeOwnAuthSession.mockResolvedValue(false);
    expect((await DELETE(del(S2))).status).toBe(404);
    expect(store.revokeOwnAuthSession).toHaveBeenCalledWith(U, S2);
  });
  it("DELETE de sa session : 200", async () => {
    store.revokeOwnAuthSession.mockResolvedValue(true);
    expect((await DELETE(del(S2))).status).toBe(200);
  });
  it("DELETE avec id invalide : 400", async () => {
    expect((await DELETE(del("pas-un-uuid"))).status).toBe(400);
  });
});
