/**
 * Item 18 (ASVS V8.2.1/V8.2.2) : un parentId doit désigner un dossier lisible
 * du même espace que le document créé ou déplacé.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

let parentRows: unknown[] = [];

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({ limit: vi.fn(async () => parentRows) })),
      })),
    })),
  },
}));
vi.mock("@/lib/auth/check-access", () => ({ checkDocumentViewAccess: vi.fn() }));

import { checkDocumentViewAccess } from "@/lib/auth/check-access";
import { validateParentInSpace } from "@/lib/documents/parent-guard";

const view = vi.mocked(checkDocumentViewAccess);
const user = { id: "u1", globalRole: "user" } as never;

beforeEach(() => {
  vi.clearAllMocks();
  view.mockResolvedValue(true);
});

describe("validateParentInSpace", () => {
  it("accepte un dossier lisible du même espace", async () => {
    parentRows = [{ id: "p", spaceId: "s1", isFolder: true }];
    expect(await validateParentInSpace(user, "p", "s1")).toEqual({ ok: true });
  });

  it("refuse (404) un parent d'un autre espace, sans distinguer de l'inexistant", async () => {
    parentRows = [{ id: "p", spaceId: "autre-org", isFolder: true }];
    const r = await validateParentInSpace(user, "p", "s1");
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(view).not.toHaveBeenCalled();
  });

  it("refuse (404) un parent inexistant", async () => {
    parentRows = [];
    expect(await validateParentInSpace(user, "p", "s1")).toMatchObject({ ok: false, status: 404 });
  });

  it("refuse (400) un parent qui n'est pas un dossier", async () => {
    parentRows = [{ id: "p", spaceId: "s1", isFolder: false }];
    expect(await validateParentInSpace(user, "p", "s1")).toMatchObject({ ok: false, status: 400 });
  });

  it("refuse (404) un parent que l'utilisateur ne peut pas lire", async () => {
    parentRows = [{ id: "p", spaceId: "s1", isFolder: true }];
    view.mockResolvedValue(false);
    expect(await validateParentInSpace(user, "p", "s1")).toMatchObject({ ok: false, status: 404 });
  });
});
