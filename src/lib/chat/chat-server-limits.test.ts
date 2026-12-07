import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "events";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/schema-chat", () => ({ chatChannelMembers: {}, chatChannels: {}, chatMessages: {} }));
vi.mock("@/lib/collab/auth-ws", () => ({ verifyWsToken: vi.fn(async () => null) }));
vi.mock("./chat-notifications", () => ({ notifyChannelMembers: vi.fn() }));
vi.mock("./channel-access", () => ({ canAccessChannel: vi.fn(), registerChatEvictor: vi.fn() }));
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { ChatServer } from "./chat-server";

function fakeWs() {
  const ws = new EventEmitter() as EventEmitter & { close: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> };
  ws.close = vi.fn();
  ws.send = vi.fn();
  return ws;
}
const send = (ws: EventEmitter, m: unknown) => ws.emit("message", Buffer.from(typeof m === "string" ? m : JSON.stringify(m)));

describe("ChatServer : validation et débit", () => {
  it("ignore un JSON invalide ou un message hors schéma sans fermer", async () => {
    const ws = fakeWs();
    new ChatServer().handleConnection(ws as never);
    send(ws, "pas du json");
    send(ws, { type: "message", channelId: "x", content: "a" });
    await new Promise((r) => setTimeout(r, 5));
    expect(ws.close).not.toHaveBeenCalled();
  });

  it("ignore les typing en excès sans fermer la socket", async () => {
    const ws = fakeWs();
    new ChatServer().handleConnection(ws as never);
    for (let i = 0; i < 200; i++) send(ws, { type: "typing", channelId: "00000000-0000-4000-8000-000000000000" });
    await new Promise((r) => setTimeout(r, 20));
    expect(ws.close).not.toHaveBeenCalled();
  });

  it("ferme la connexion (4429) au-delà du plafond de tentatives d'authentification", async () => {
    const ws = fakeWs();
    new ChatServer().handleConnection(ws as never);
    for (let i = 0; i < 7; i++) send(ws, { type: "auth", token: "t" });
    await new Promise((r) => setTimeout(r, 20));
    expect(ws.close).toHaveBeenCalledWith(4429, "Trop de messages");
  });
});

describe("ChatServer : réévaluation (item 46)", () => {
  it("ferme les sockets dont la session est révoquée et garde les autres", async () => {
    vi.resetModules();
    vi.doMock("@/lib/realtime/ws-revalidate", () => ({
      revalidateIntervalMs: () => 0,
      createPassCache: () => async (c: { sid: string }) => (c.sid === "dead" ? "session_revoked" : null),
    }));
    const { ChatServer: CS } = await import("./chat-server");
    const server = new CS();
    const mk = (sid: string) => ({ _userId: "u", _sid: sid, _authed: true, close: vi.fn() });
    const dead = mk("dead");
    const live = mk("live");
    (server as unknown as { allSockets: Set<unknown> }).allSockets = new Set([dead, live]);
    await server.revalidateAll();
    expect(dead.close).toHaveBeenCalledWith(4401, "Session révoquée");
    expect(live.close).not.toHaveBeenCalled();
    vi.doUnmock("@/lib/realtime/ws-revalidate");
  });
});

describe("ChatServer : course à l'ouverture et passes (I1, I2)", () => {
  it("ferme une socket dont la session est révoquée entre la vérification et l'enregistrement", async () => {
    vi.resetModules();
    vi.doMock("@/lib/collab/auth-ws", () => ({
      verifyWsToken: vi.fn(async () => ({ id: "u1", name: "U", sid: "s1", orgId: "o1" })),
    }));
    vi.doMock("@/lib/realtime/ws-revalidate", () => ({
      revalidateIntervalMs: () => 0,
      createPassCache: () => async () => null,
      revalidateIdentity: vi.fn(async () => "session_revoked"),
    }));
    const { ChatServer: CS } = await import("./chat-server");
    const { listWsConnections, clearWsConnections } = await import("@/lib/realtime/ws-connections");
    clearWsConnections();
    const ws = fakeWs();
    new CS().handleConnection(ws as never);
    send(ws, { type: "auth", token: "t" });
    await new Promise((r) => setTimeout(r, 20));
    expect(ws.close).toHaveBeenCalledWith(4401, "Session révoquée");
    expect(listWsConnections()).toHaveLength(0);
    vi.doUnmock("@/lib/collab/auth-ws");
    vi.doUnmock("@/lib/realtime/ws-revalidate");
  });

  it("la réévaluation traite les sockets en parallèle borné, une lecture d'identité par session", async () => {
    vi.resetModules();
    let active = 0;
    let max = 0;
    vi.doMock("@/lib/realtime/ws-revalidate", () => ({
      revalidateIntervalMs: () => 0,
      revalidateIdentity: vi.fn(),
      createPassCache: () => async () => {
        active += 1;
        max = Math.max(max, active);
        await new Promise((r) => setTimeout(r, 3));
        active -= 1;
        return null;
      },
    }));
    const { ChatServer: CS } = await import("./chat-server");
    const server = new CS();
    const socks = Array.from({ length: 40 }, (_, i) => ({ _userId: `u${i}`, _sid: `s${i}`, _authed: true, close: vi.fn() }));
    (server as unknown as { allSockets: Set<unknown> }).allSockets = new Set(socks);
    await server.revalidateAll();
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(10);
    vi.doUnmock("@/lib/realtime/ws-revalidate");
  });

  it("ne lance pas une seconde passe tant que la première tourne", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    process.env.WS_REVALIDATE_INTERVAL_MS = "10";
    vi.doMock("@/lib/realtime/ws-revalidate", () => ({
      revalidateIntervalMs: () => 10,
      revalidateIdentity: vi.fn(),
      createPassCache: () => () => new Promise(() => {}), // ne se termine jamais
    }));
    const { ChatServer: CS } = await import("./chat-server");
    const server = new CS();
    const spy = vi.spyOn(server, "revalidateAll");
    (server as unknown as { allSockets: Set<unknown> }).allSockets = new Set([{ _userId: "u", _sid: "s", close: vi.fn() }]);
    server.startRevalidation();
    await vi.advanceTimersByTimeAsync(55);
    expect(spy).toHaveBeenCalledTimes(1);
    server.stopRevalidation();
    vi.useRealTimers();
    delete process.env.WS_REVALIDATE_INTERVAL_MS;
    vi.doUnmock("@/lib/realtime/ws-revalidate");
  });
});
