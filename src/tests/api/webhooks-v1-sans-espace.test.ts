/**
 * Item 48 (F5, V8.2.1, V8.4.1, V14.2.1) : un webhook sans espace reçoit les
 * événements de toute l'organisation. Sa création est réservée aux
 * administrateurs ; la livraison est filtrée par droit de lecture du
 * propriétaire du webhook.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  insertValues: vi.fn(),
}));

vi.mock("@/lib/api/auth-api", () => ({
  authenticateApiRequest: h.authenticateApiRequest,
  requireScope: vi.fn(() => null),
}));
vi.mock("@/lib/db", () => {
  const chain: Record<string, unknown> = {
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    then: (r: (v: unknown[]) => void) => Promise.resolve([]).then(r),
  };
  return { db: { select: vi.fn(() => chain), insert: vi.fn(() => ({ values: h.insertValues })) } };
});

import { POST } from "@/app/api/v1/webhooks/route";

const post = () =>
  POST(
    new Request("http://x/api/v1/webhooks", {
      method: "POST",
      body: JSON.stringify({ url: "https://203.0.113.10/hook", events: ["document.created"] }),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  h.insertValues.mockReturnValue({ returning: vi.fn(async () => [{ id: "w1" }]) });
});

describe("POST /api/v1/webhooks sans espace", () => {
  it("refuse un non-administrateur sans écriture", async () => {
    h.authenticateApiRequest.mockResolvedValue({
      user: { id: "u1", orgId: "o1", email: "u@x.y", name: "U", globalRole: "editor" },
    });
    const res = await post();
    expect(res.status).toBe(403);
    expect(h.insertValues).not.toHaveBeenCalled();
  });

  it("accepte un administrateur", async () => {
    h.authenticateApiRequest.mockResolvedValue({
      user: { id: "u1", orgId: "o1", email: "u@x.y", name: "U", globalRole: "admin" },
    });
    const res = await post();
    expect(res.status).toBe(201);
  });

  it("chiffre le secret au repos (v1 si ENCRYPTION_WRITE_FORMAT=v1) et ne renvoie le clair qu'une fois (item 30)", async () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    process.env.ENCRYPTION_WRITE_FORMAT = "v1";
    h.authenticateApiRequest.mockResolvedValue({
      user: { id: "u1", orgId: "o1", email: "u@x.y", name: "U", globalRole: "admin" },
    });
    const res = await post();
    const body = await res.json();
    const clair = (body.data ?? body).secret as string;
    expect(clair).toMatch(/^[0-9a-f]{64}$/);
    const stocke = h.insertValues.mock.calls[0][0].secret as string;
    expect(stocke.startsWith("v1:")).toBe(true);
    expect(stocke).not.toContain(clair);
    delete process.env.ENCRYPTION_WRITE_FORMAT;
  });

  it("par défaut (version N) : écrit l'ancien format, lisible par l'ancien runtime", async () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    delete process.env.ENCRYPTION_WRITE_FORMAT;
    h.authenticateApiRequest.mockResolvedValue({
      user: { id: "u1", orgId: "o1", email: "u@x.y", name: "U", globalRole: "admin" },
    });
    const res = await post();
    const clair = ((await res.json()).data ?? {}).secret as string | undefined;
    const stocke = h.insertValues.mock.calls.at(-1)![0].secret as string;
    expect(stocke.startsWith("v1:")).toBe(false);
    expect(stocke).toMatch(/^[0-9a-f]{32}:[0-9a-f]{32}:/);
    if (clair) expect(stocke).not.toContain(clair);
  });
});
