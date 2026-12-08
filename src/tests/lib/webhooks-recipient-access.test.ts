/**
 * Item 48 : la livraison d'un événement est filtrée par le droit de lecture
 * du propriétaire du webhook (espace) et le plafond de classification.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as unknown[][],
  checkSpaceReadAccess: vi.fn(),
  filterViewableDocuments: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const next = () => {
    const chain: Record<string, unknown> = {
      from: vi.fn(() => chain),
      where: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      then: (r: (v: unknown[]) => void) => Promise.resolve(h.rows.shift() ?? []).then(r),
    };
    return chain;
  };
  return { db: { select: vi.fn(next) } };
});
vi.mock("@/lib/auth/check-access", () => ({
  checkSpaceReadAccess: h.checkSpaceReadAccess,
  isGlobalAdmin: (u: { globalRole: string }) => u.globalRole === "admin" || u.globalRole === "super_admin",
}));
vi.mock("@/lib/auth/document-visibility", () => ({ filterViewableDocuments: h.filterViewableDocuments }));

import { webhookOwnerMayReceive } from "@/lib/webhooks/recipient-access";

const owner = (role = "editor") => ({ id: "u1", email: "u@x.y", name: "U", globalRole: role, capabilities: [] });
const wh = { userId: "u1" } as never;
const doc = { id: "d1", spaceId: "s1", classification: "secret", createdBy: "u2" };

beforeEach(() => {
  vi.clearAllMocks();
  h.rows = [];
  h.checkSpaceReadAccess.mockResolvedValue(true);
  h.filterViewableDocuments.mockImplementation(async (_u: unknown, r: unknown[]) => r);
});

describe("webhookOwnerMayReceive", () => {
  it("refuse si le propriétaire n'existe plus", async () => {
    h.rows = [[]];
    expect(await webhookOwnerMayReceive(wh, { spaceId: "s1" }, "o1")).toBe(false);
  });

  it("refuse si le propriétaire ne lit pas l'espace de l'événement", async () => {
    h.rows = [[owner()]];
    h.checkSpaceReadAccess.mockResolvedValue(false);
    expect(await webhookOwnerMayReceive(wh, { spaceId: "s1" }, "o1")).toBe(false);
    expect(h.checkSpaceReadAccess).toHaveBeenCalledWith(expect.objectContaining({ id: "u1" }), "s1", { orgId: "o1" });
  });

  it("refuse si le document dépasse le plafond du propriétaire", async () => {
    h.rows = [[owner()], [doc]];
    h.filterViewableDocuments.mockResolvedValue([]);
    expect(await webhookOwnerMayReceive(wh, { spaceId: "s1", documentId: "d1" }, "o1")).toBe(false);
  });

  it("accepte quand l'espace et le document sont lisibles", async () => {
    h.rows = [[owner()], [doc]];
    expect(await webhookOwnerMayReceive(wh, { spaceId: "s1", documentId: "d1" }, "o1")).toBe(true);
  });

  it("événement sans espace : réservé à un administrateur", async () => {
    h.rows = [[owner("editor")]];
    expect(await webhookOwnerMayReceive(wh, {}, "o1")).toBe(false);
    h.rows = [[owner("admin")]];
    expect(await webhookOwnerMayReceive(wh, {}, "o1")).toBe(true);
  });
});
