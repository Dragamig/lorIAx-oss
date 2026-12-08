/**
 * R9 : PATCH message, liste des canaux et notifications se fient à
 * l'appartenance réelle (canAccessChannel), pas à la seule ligne de canal.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  access: vi.fn(async (_u: string, _c: string, _o?: string) => false),
  orgId: { v: "org-1" as string | null },
  rows: [] as unknown[][],
  inserts: { n: 0 },
  updates: { n: 0 },
}));

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", globalRole: "user" })),
}));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => h.orgId.v) }));
vi.mock("@/lib/chat/channel-access", () => ({ canAccessChannel: h.access }));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/db", () => {
  let call = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mk = (): any => {
    const rows = h.rows[call++] ?? [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const self: any = {
      then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => Promise.resolve(rows).then(r, j),
      from: () => self,
      innerJoin: () => self,
      where: () => self,
      orderBy: () => Promise.resolve(rows),
      limit: () => Promise.resolve(rows),
      set: () => { h.updates.n++; return self; },
      values: () => { h.inserts.n++; return Promise.resolve([]); },
      returning: () => Promise.resolve(rows),
    };
    return self;
  };
  return {
    db: {
      select: vi.fn(() => mk()),
      update: vi.fn(() => mk()),
      insert: vi.fn(() => mk()),
      execute: vi.fn(),
      __reset: () => { call = 0; },
    },
  };
});

import { db } from "@/lib/db";
import { PATCH } from "@/app/api/chat/messages/[id]/route";
import { GET as LIST } from "@/app/api/chat/channels/route";
import { notifyChannelMembers } from "@/lib/chat/chat-notifications";

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (db as any).__reset();
  h.access.mockReset();
  h.access.mockResolvedValue(false);
  h.orgId.v = "org-1";
  h.rows = [];
  h.inserts.n = 0;
  h.updates.n = 0;
});

describe("PATCH /api/chat/messages/[id]", () => {
  const call = () =>
    PATCH(
      new NextRequest("http://localhost/api/chat/messages/m1", {
        method: "PATCH",
        body: JSON.stringify({ content: "x" }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id: "m1" }) }
    );
  const msg = { id: "m1", channelId: "c1", authorId: "u1", createdAt: new Date(), deletedAt: null };

  it("403 pour un ex-membre dont la ligne subsiste", async () => {
    h.rows = [[msg]];
    const res = await call();
    expect(res.status).toBe(403);
    expect(h.updates.n).toBe(0);
  });

  it("403 hors organisation (organisation de requête irrésolue)", async () => {
    h.rows = [[msg]];
    h.orgId.v = null;
    h.access.mockResolvedValue(true);
    expect((await call()).status).toBe(403);
    expect(h.updates.n).toBe(0);
  });
});

describe("GET /api/chat/channels", () => {
  it("n'expose pas un canal dont l'appartenance réelle est perdue", async () => {
    h.rows = [[{ id: "c1" }, { id: "c2" }]];
    h.access.mockImplementation(async (_u, c) => c === "c2");
    const res = await LIST();
    expect(await res.json()).toEqual([{ id: "c2" }]);
  });

  it("liste vide hors organisation", async () => {
    h.orgId.v = null;
    const res = await LIST();
    expect(await res.json()).toEqual([]);
  });
});

describe("notifyChannelMembers", () => {
  it("ne notifie pas un ex-membre", async () => {
    h.rows = [[{ userId: "ex" }, { userId: "ok" }]];
    h.access.mockImplementation(async (u) => u === "ok");
    await notifyChannelMembers({
      channelId: "c1", authorId: "a", messageId: "m", content: "hi", connectedUserIds: new Set(),
    });
    expect(h.inserts.n).toBe(1);
    expect(h.access).toHaveBeenCalledTimes(2);
  });

  it("aucune notification quand plus personne n'est en droit", async () => {
    h.rows = [[{ userId: "ex" }]];
    await notifyChannelMembers({
      channelId: "c1", authorId: "a", messageId: "m", content: "hi", connectedUserIds: new Set(),
    });
    expect(h.inserts.n).toBe(0);
  });
});
