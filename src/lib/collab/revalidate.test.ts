import { describe, expect, it, vi } from "vitest";

vi.mock("./auth-ws", () => ({ checkCollabDocumentEditAccess: vi.fn(), checkCollabDocumentViewAccess: vi.fn() }));
vi.mock("@/lib/realtime/ws-revalidate", () => ({ createPassCache: vi.fn(), revalidateIntervalMs: () => 0 }));
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { revalidateCollabConnections } from "./revalidate";

function conn(user: Record<string, unknown> | undefined, readOnly = false) {
  return { readOnly, context: { user }, close: vi.fn(), sendStateless: vi.fn(), webSocket: { close: vi.fn() } };
}
function server(conns: ReturnType<typeof conn>[]) {
  return { documents: new Map([["doc1", { name: "doc1", getConnections: () => conns }]]) };
}
const user = { id: "u1", sid: "s1", orgId: "o1", connectedAt: 1 };

describe("revalidateCollabConnections (item 46)", () => {
  it("ferme une connexion dont la session est révoquée", async () => {
    const c = conn(user);
    const r = await revalidateCollabConnections(server([c]), {
      identity: async () => "session_revoked",
      canView: vi.fn(),
      canEdit: vi.fn(),
    });
    expect(r.closed).toBe(1);
    expect(c.close).toHaveBeenCalledWith({ code: 4401, reason: "Session révoquée" });
    expect(c.webSocket.close).toHaveBeenCalled();
  });
  it("ferme une connexion sans session (fail-closed)", async () => {
    const c = conn({ id: "u1" });
    const r = await revalidateCollabConnections(server([c]), { identity: async () => null, canView: vi.fn(), canEdit: vi.fn() });
    expect(r.closed).toBe(1);
  });
  it("ferme quand le droit de lecture est perdu", async () => {
    const c = conn(user);
    const r = await revalidateCollabConnections(server([c]), {
      identity: async () => null,
      canView: vi.fn(async () => false),
      canEdit: vi.fn(async () => false),
    });
    expect(r.closed).toBe(1);
    expect(c.close).toHaveBeenCalledWith({ code: 4401, reason: "Accès refusé" });
    expect(c.webSocket.close).not.toHaveBeenCalled();
  });
  it("passe en lecture seule quand seul le droit d'écriture est perdu", async () => {
    const c = conn(user);
    const r = await revalidateCollabConnections(server([c]), {
      identity: async () => null,
      canView: vi.fn(async () => true),
      canEdit: vi.fn(async () => false),
    });
    expect(r).toEqual({ closed: 0, downgraded: 1 });
    expect(c.readOnly).toBe(true);
    expect((c as unknown as { sendStateless: ReturnType<typeof vi.fn> }).sendStateless).toHaveBeenCalledWith(JSON.stringify({ type: "readonly" }));
    expect(c.close).not.toHaveBeenCalled();
  });
  it("conserve une connexion intacte et ne coupe pas sur erreur de lecture", async () => {
    const ok = conn(user);
    const r1 = await revalidateCollabConnections(server([ok]), {
      identity: async () => null,
      canView: vi.fn(async () => true),
      canEdit: vi.fn(async () => true),
    });
    expect(r1).toEqual({ closed: 0, downgraded: 0 });
    const flaky = conn(user);
    const r2 = await revalidateCollabConnections(server([flaky]), {
      identity: async () => null,
      canView: vi.fn(async () => {
        throw new Error("db");
      }),
      canEdit: vi.fn(),
    });
    expect(r2.closed).toBe(0);
  });
});

describe("revalidateCollabConnections : concurrence bornée (I2)", () => {
  it("contrôle les connexions en parallèle sans dépasser 10", async () => {
    let active = 0;
    let max = 0;
    const conns = Array.from({ length: 40 }, (_, i) => conn({ id: `u${i}`, sid: `s${i}`, orgId: "o1", connectedAt: 1 }));
    await revalidateCollabConnections(server(conns), {
      identity: async () => {
        active += 1;
        max = Math.max(max, active);
        await new Promise((r) => setTimeout(r, 3));
        active -= 1;
        return null;
      },
      canView: vi.fn(async () => true),
      canEdit: vi.fn(async () => true),
    });
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(10);
  });
});
