/**
 * Écriture Yjs : la permission d'espace prime sur la qualité d'auteur.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  byTable: new Map<unknown, unknown[]>(),
  space: null as string | null,
}));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = { current: undefined };
  self.select = vi.fn(() => self);
  self.from = vi.fn((t: unknown) => {
    self.current = t;
    return self;
  });
  self.innerJoin = vi.fn(() => self);
  self.where = vi.fn(() => self);
  self.limit = vi.fn(() => Promise.resolve(state.byTable.get(self.current) ?? []));
  return { db: self };
});
vi.mock("jose", () => ({ jwtVerify: vi.fn() }));
vi.mock("@/lib/auth/check-access", () => ({
  getSpacePermission: vi.fn(async () => state.space),
  getDocumentPermission: vi.fn(async () => null),
}));

import { checkCollabDocumentEditAccess } from "@/lib/collab/auth-ws";
import { users, documents } from "@/lib/db/schema";

const setup = (level: string | null) => {
  state.space = level;
  state.byTable = new Map<unknown, unknown[]>([
    [users, [{ globalRole: "member" }]],
    [documents, [{ spaceId: "s1", createdBy: "author", organizationId: "org-a", ownerUserId: "boss" }]],
  ]);
};

beforeEach(() => {
  state.byTable = new Map();
  state.space = null;
});

describe("checkCollabDocumentEditAccess : auteur et permission d'espace", () => {
  it("refuse l'écriture à l'auteur rétrogradé viewer", async () => {
    setup("viewer");
    await expect(checkCollabDocumentEditAccess("author", "d1", "org-a")).resolves.toBe(false);
  });

  it("refuse l'écriture à l'auteur sans permission d'espace", async () => {
    setup(null);
    await expect(checkCollabDocumentEditAccess("author", "d1", "org-a")).resolves.toBe(false);
  });

  it("accepte l'auteur editor", async () => {
    setup("editor");
    await expect(checkCollabDocumentEditAccess("author", "d1", "org-a")).resolves.toBe(true);
  });
});
