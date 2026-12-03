/** Schémas stricts de /api/admin/teams et /members (ASVS V2.2.1, V15.3.3). */
import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ writes: 0 }));

function chain(rows: unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => Promise.resolve(rows).then(r, j),
  };
  for (const m of ["from", "where", "set", "values", "limit", "returning", "innerJoin", "orderBy"]) {
    self[m] = vi.fn(() => self);
  }
  return self;
}

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "a", globalRole: "admin" })),
}));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => "org-a") }));
vi.mock("@/lib/git/repository", () => ({ initRepository: vi.fn() }));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/calendar/auto-provision", () => ({
  ensureTeamCalendar: vi.fn(async () => {}),
  subscribeToTeamCalendar: vi.fn(async () => {}),
  unsubscribeFromTeamCalendar: vi.fn(async () => {}),
}));
vi.mock("@/lib/chat/channel-hooks", () => ({ createTeamChannel: vi.fn(async () => {}) }));
vi.mock("@/lib/chat/channel-access", () => ({ removeUserFromTeamChannels: vi.fn(async () => {}) }));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => chain([{ id: "x", userId: "u" }])),
    insert: vi.fn(() => {
      h.writes += 1;
      return chain([{ id: "t1", slug: "s" }]);
    }),
    update: vi.fn(() => {
      h.writes += 1;
      return chain([]);
    }),
    delete: vi.fn(() => {
      h.writes += 1;
      return chain([]);
    }),
  },
}));

const UID = "33333333-3333-4333-8333-333333333333";
const req = (method: string, body: unknown) =>
  new NextRequest("http://localhost/api/admin/teams", {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const ctx = { params: Promise.resolve({ teamId: UID }) };

describe("/api/admin/teams : schéma", () => {
  it("POST refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/admin/teams/route");
    const res = await POST(req("POST", { name: "A", organizationId: "autre" }));
    expect(res.status).toBe(400);
    expect(h.writes).toBe(0);
  });
  it("POST refuse un nom non texte", async () => {
    const { POST } = await import("@/app/api/admin/teams/route");
    expect((await POST(req("POST", { name: 12 }))).status).toBe(400);
  });
  it("POST nominal", async () => {
    const { POST } = await import("@/app/api/admin/teams/route");
    expect((await POST(req("POST", { name: "Équipe", description: null }))).status).toBe(201);
  });
  it("DELETE refuse un id non UUID", async () => {
    const { DELETE } = await import("@/app/api/admin/teams/route");
    expect((await DELETE(req("DELETE", { id: "1 OR 1=1" }))).status).toBe(400);
  });
});

describe("/api/admin/teams/[teamId]/members : schéma", () => {
  it("POST refuse un rôle hors liste", async () => {
    const { POST } = await import("@/app/api/admin/teams/[teamId]/members/route");
    expect((await POST(req("POST", { userId: UID, role: "root" }), ctx)).status).toBe(400);
  });
  it("POST refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/admin/teams/[teamId]/members/route");
    expect((await POST(req("POST", { userId: UID, x: 1 }), ctx)).status).toBe(400);
  });
  it("PATCH refuse un userId manquant", async () => {
    const { PATCH } = await import("@/app/api/admin/teams/[teamId]/members/route");
    expect((await PATCH(req("PATCH", { role: "admin" }), ctx)).status).toBe(400);
  });
  it("PATCH nominal", async () => {
    const { PATCH } = await import("@/app/api/admin/teams/[teamId]/members/route");
    expect((await PATCH(req("PATCH", { userId: UID, role: "admin" }), ctx)).status).toBe(200);
  });
});
