import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearWsConnections, evictWsConnections, listWsConnections, registerWsConnection } from "./ws-connections";

describe("registre des connexions WebSocket", () => {
  beforeEach(() => clearWsConnections());

  it("expulse par utilisateur, par session et sauf une session", () => {
    const a = { userId: "u1", sid: "s1", close: vi.fn() };
    const b = { userId: "u1", sid: "s2", close: vi.fn() };
    const c = { userId: "u2", sid: "s3", close: vi.fn() };
    [a, b, c].forEach(registerWsConnection);
    expect(evictWsConnections({ userId: "u1", exceptSid: "s1" })).toBe(1);
    expect(b.close).toHaveBeenCalled();
    expect(a.close).not.toHaveBeenCalled();
    expect(evictWsConnections({ sid: "s1" })).toBe(1);
    expect(listWsConnections()).toEqual([c]);
    expect(evictWsConnections({ userId: "u2" })).toBe(1);
    expect(listWsConnections()).toHaveLength(0);
  });

  it("une socket qui lève à la fermeture ne bloque pas les autres, le retrait désenregistre", () => {
    const bad = { userId: "u1", sid: "s1", close: vi.fn(() => { throw new Error("x"); }) };
    const ok = { userId: "u1", sid: "s2", close: vi.fn() };
    registerWsConnection(bad);
    const off = registerWsConnection(ok);
    off();
    expect(evictWsConnections({ userId: "u1" })).toBe(1);
    expect(ok.close).not.toHaveBeenCalled();
  });
});
