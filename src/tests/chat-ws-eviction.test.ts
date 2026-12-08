/**
 * Item 45 (F2) : un membre retiré perd sa room WebSocket, et le contrôle
 * d'accès du serveur de chat suit l'appartenance réelle.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ access: true, evictor: undefined as undefined | ((u: string, c: string[]) => void) }));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    innerJoin: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve([])),
    then: (resolve: (v: unknown[]) => void) => resolve([]),
    insert: vi.fn(() => self),
    values: vi.fn(() => self),
    returning: vi.fn(() =>
      Promise.resolve([{ id: "m1", channelId: "11111111-1111-4111-8111-111111111111", content: "salut", createdAt: new Date() }])
    ),
  };
  return { db: self };
});
vi.mock("@/lib/chat/channel-access", () => ({
  canAccessChannel: vi.fn(async () => h.access),
  registerChatEvictor: (fn: (u: string, c: string[]) => void) => {
    h.evictor = fn;
  },
}));
const verifyWsToken = vi.hoisted(() => vi.fn());
vi.mock("@/lib/collab/auth-ws", () => ({ verifyWsToken }));
vi.mock("@/lib/realtime/ws-revalidate", () => ({
  revalidateIdentity: vi.fn(async () => null),
  createPassCache: () => async () => null,
  revalidateIntervalMs: () => 0,
}));
vi.mock("@/lib/chat/chat-notifications", () => ({ notifyChannelMembers: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { ChatServer } from "@/lib/chat/chat-server";

type Handler = (raw: Buffer) => Promise<void>;
function fakeWs() {
  const handlers: Record<string, Handler> = {};
  const ws = {
    readyState: 1,
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn((evt: string, fn: Handler) => {
      handlers[evt] = fn;
    }),
  };
  return { ws, emit: (m: unknown) => handlers.message(Buffer.from(JSON.stringify(m))) };
}
const sent = (ws: { send: ReturnType<typeof vi.fn> }) => ws.send.mock.calls.map((c) => JSON.parse(c[0] as string));

async function connect(id: string, server: ChatServer) {
  verifyWsToken.mockResolvedValue({ id, name: id, orgId: "org-a" });
  const c = fakeWs();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  server.handleConnection(c.ws as any);
  await c.emit({ type: "auth", token: "t" });
  return c;
}

beforeEach(() => {
  h.access = true;
  h.evictor = undefined;
});

describe("ChatServer : appartenance réelle et expulsion", () => {
  it("refuse un message quand l'accès réel est perdu", async () => {
    const server = new ChatServer();
    const a = await connect("u1", server);
    h.access = false;
    await a.emit({ type: "message", channelId: "11111111-1111-4111-8111-111111111111", content: "salut" });
    expect(sent(a.ws).some((m) => m.type === "error" && m.code === 403)).toBe(true);
    expect(sent(a.ws).some((m) => m.type === "message")).toBe(false);
  });

  it("l'expulsion retire la socket de la room : plus aucune diffusion reçue", async () => {
    const server = new ChatServer();
    const a = await connect("u1", server);
    const b = await connect("u2", server);
    await a.emit({ type: "message", channelId: "11111111-1111-4111-8111-111111111111", content: "un" }); // a rejoint c1
    await b.emit({ type: "message", channelId: "11111111-1111-4111-8111-111111111111", content: "deux" }); // b rejoint c1
    b.ws.send.mockClear();

    expect(h.evictor).toBeTypeOf("function");
    h.evictor!("u2", ["11111111-1111-4111-8111-111111111111"]);
    h.access = false;

    await a.emit({ type: "message", channelId: "11111111-1111-4111-8111-111111111111", content: "trois" });
    expect(sent(b.ws).some((m) => m.type === "message")).toBe(false);
  });

  it("l'expulsion invalide le cache d'appartenance (nouveau contrôle au message suivant)", async () => {
    const server = new ChatServer();
    const a = await connect("u1", server);
    await a.emit({ type: "message", channelId: "11111111-1111-4111-8111-111111111111", content: "un" });
    h.evictor!("u1", ["11111111-1111-4111-8111-111111111111"]);
    h.access = false;
    a.ws.send.mockClear();
    await a.emit({ type: "message", channelId: "11111111-1111-4111-8111-111111111111", content: "deux" });
    expect(sent(a.ws).some((m) => m.type === "error" && m.code === 403)).toBe(true);
  });
});
