/**
 * Item 45 (F2) : retirer un membre d'une équipe ou d'un espace le retire aussi du chat.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  removeTeam: vi.fn(async () => {}),
  pruneSpace: vi.fn(async () => {}),
}));

vi.mock("@/lib/chat/channel-access", () => ({
  removeUserFromTeamChannels: h.removeTeam,
  pruneSpaceChannels: h.pruneSpace,
}));
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "admin", globalRole: "admin" })),
}));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => "org-a") }));
vi.mock("@/lib/auth/check-access", () => ({ getSpacePermission: vi.fn(async () => "admin") }));
vi.mock("@/lib/calendar/auto-provision", () => ({
  subscribeToTeamCalendar: vi.fn(),
  unsubscribeFromTeamCalendar: vi.fn(async () => {}),
}));
vi.mock("@/lib/org/scoped-space", () => ({
  getSpaceBySlugForRequest: vi.fn(async () => ({ id: "s1", ownerUserId: "admin" })),
}));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(), createNotifications: vi.fn() }));
vi.mock("@/lib/onboarding/progress", () => ({ recordIfRealSpace: vi.fn() }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: vi.fn(async () => []) }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    innerJoin: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve([{ id: "t1" }])),
    delete: vi.fn(() => self),
    then: (resolve: (v: unknown[]) => void) => resolve([{ id: "t1" }]),
  };
  return { db: self };
});

beforeEach(() => vi.clearAllMocks());

describe("retraits et chat", () => {
  it("retrait d'un membre d'équipe : retire des canaux de chat", async () => {
    const { DELETE } = await import("@/app/api/admin/teams/[teamId]/members/route");
    const res = await DELETE(
      new NextRequest("http://localhost/api/admin/teams/t1/members?userId=u9", { method: "DELETE" }),
      { params: Promise.resolve({ teamId: "t1" }) }
    );
    expect(res.status).toBe(200);
    expect(h.removeTeam).toHaveBeenCalledWith("t1", "u9");
  });

  it("retrait d'un membre d'espace : revalide le canal de l'espace", async () => {
    const { DELETE } = await import("@/app/api/spaces/[slug]/members/route");
    const res = await DELETE(
      new NextRequest("http://localhost/api/spaces/x/members?permissionId=p1", { method: "DELETE" }),
      { params: Promise.resolve({ slug: "x" }) }
    );
    expect(res.status).toBe(200);
    expect(h.pruneSpace).toHaveBeenCalledWith("s1");
  });
});
