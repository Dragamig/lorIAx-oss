import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ returning: [] as { id: string }[] }));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    update: () => self,
    set: () => self,
    where: () => self,
    returning: async () => h.returning,
    then: (res: (v: unknown) => void) => res(undefined),
  };
  return { db: self };
});
vi.mock("@/lib/db/schema", () => ({ authSessions: {} }));
vi.mock("@/lib/logger", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("drizzle-orm", () => ({ and: () => 0, desc: () => 0, eq: () => 0, isNull: () => 0, ne: () => 0 }));

import {
  revokeAllUserAuthSessions,
  revokeAuthSession,
  revokeOtherUserAuthSessions,
  revokeOwnAuthSession,
} from "../session-store";
import { clearWsConnections, listWsConnections, registerWsConnection } from "@/lib/realtime/ws-connections";

function setup() {
  const conns = {
    a: { userId: "u1", sid: "s1", close: vi.fn() },
    b: { userId: "u1", sid: "s2", close: vi.fn() },
    c: { userId: "u2", sid: "s3", close: vi.fn() },
  };
  Object.values(conns).forEach(registerWsConnection);
  return conns;
}

describe("révocation de session : expulsion des sockets (R18)", () => {
  beforeEach(() => {
    clearWsConnections();
    h.returning = [{ id: "x" }];
  });

  it("revokeAuthSession expulse les sockets de la session", async () => {
    const c = setup();
    await revokeAuthSession("s1");
    expect(c.a.close).toHaveBeenCalled();
    expect(c.b.close).not.toHaveBeenCalled();
  });
  it("revokeAllUserAuthSessions expulse toutes les sockets du compte", async () => {
    const c = setup();
    await revokeAllUserAuthSessions("u1");
    expect(c.a.close).toHaveBeenCalled();
    expect(c.b.close).toHaveBeenCalled();
    expect(c.c.close).not.toHaveBeenCalled();
  });
  it("revokeOtherUserAuthSessions garde la session courante", async () => {
    const c = setup();
    await revokeOtherUserAuthSessions("u1", "s1");
    expect(c.a.close).not.toHaveBeenCalled();
    expect(c.b.close).toHaveBeenCalled();
  });
  it("revokeOwnAuthSession n'expulse que si une ligne a été révoquée", async () => {
    const c = setup();
    h.returning = [];
    expect(await revokeOwnAuthSession("u1", "s1")).toBe(false);
    expect(c.a.close).not.toHaveBeenCalled();
    h.returning = [{ id: "s1" }];
    expect(await revokeOwnAuthSession("u1", "s1")).toBe(true);
    expect(c.a.close).toHaveBeenCalled();
    expect(listWsConnections()).toHaveLength(2);
  });
});
