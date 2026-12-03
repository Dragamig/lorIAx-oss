/**
 * Item 45 (F2) : l'historique d'un canal exige l'appartenance réelle, pas la
 * seule ligne chat_channel_members.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ access: false, selects: 0 }));

vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: vi.fn(async () => ({ id: "u1" })) }));
vi.mock("@/lib/chat/channel-access", () => ({ canAccessChannel: vi.fn(async () => h.access) }));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => {
      h.selects += 1;
      return self;
    }),
    from: vi.fn(() => self),
    leftJoin: vi.fn(() => self),
    where: vi.fn(() => self),
    orderBy: vi.fn(() => self),
    // La ligne de membre existe toujours (le bug) ; l'historique aussi.
    limit: vi.fn(() => Promise.resolve([{ channelId: "c1", userId: "u1", id: "m" }])),
  };
  return { db: self };
});

import { GET } from "@/app/api/chat/channels/[id]/messages/route";

const call = () =>
  GET(new NextRequest("http://localhost/api/chat/channels/c1/messages"), {
    params: Promise.resolve({ id: "c1" }),
  });

beforeEach(() => {
  h.selects = 0;
});

describe("GET /api/chat/channels/[id]/messages", () => {
  it("403 pour un ex-membre d'équipe dont la ligne de canal subsiste", async () => {
    h.access = false;
    const res = await call();
    expect(res.status).toBe(403);
    expect(h.selects).toBe(0);
  });

  it("200 pour un membre réel", async () => {
    h.access = true;
    const res = await call();
    expect(res.status).toBe(200);
  });
});
