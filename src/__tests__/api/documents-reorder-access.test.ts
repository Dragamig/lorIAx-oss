/** Item 18 : PATCH /api/documents/reorder contrôle chaque document et chaque parent. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { docRows, updateMock, edit, validateParent } = vi.hoisted(() => ({
  docRows: { value: [] as unknown[] },
  updateMock: vi.fn(),
  edit: vi.fn(),
  validateParent: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const self: Record<string, unknown> = {};
  self.select = vi.fn(() => self);
  self.from = vi.fn(() => self);
  self.where = vi.fn(() => Promise.resolve(docRows.value));
  self.update = vi.fn(() => {
    updateMock();
    return { set: vi.fn(() => ({ where: vi.fn(async () => {}) })) };
  });
  return { db: self };
});
vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "u1", globalRole: "user" })),
}));
vi.mock("@/lib/auth/check-access", () => ({ checkDocumentEditAccess: edit }));
vi.mock("@/lib/documents/parent-guard", () => ({ validateParentInSpace: validateParent }));

import { PATCH } from "@/app/api/documents/reorder/route";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const call = (items: { id: string; position: number; parentId?: string }[]) => {
  docRows.value = items.map((i) => ({ id: i.id, spaceId: "s1" }));
  return PATCH(new NextRequest("http://x/api/documents/reorder", { method: "PATCH", body: JSON.stringify({ items }) }));
};

beforeEach(() => {
  vi.clearAllMocks();
  edit.mockResolvedValue(true);
  validateParent.mockResolvedValue({ ok: true });
});

describe("PATCH /api/documents/reorder", () => {
  it("accepte quand tous les documents sont modifiables", async () => {
    const res = await call([{ id: A, position: 0 }, { id: B, position: 1 }]);
    expect(res.status).toBe(200);
    expect(edit).toHaveBeenCalledTimes(2);
    expect(updateMock).toHaveBeenCalledTimes(2);
  });

  it("refuse globalement si un seul document n'est pas modifiable, sans rien écrire", async () => {
    edit.mockImplementation(async (_u: unknown, _s: string, id: string) => id === A);
    const res = await call([{ id: A, position: 0 }, { id: B, position: 1 }]);
    expect(res.status).toBe(403);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("refuse un document d'une autre organisation (édition refusée)", async () => {
    edit.mockResolvedValue(false);
    const res = await call([{ id: A, position: 0 }]);
    expect(res.status).toBe(403);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("refuse un parentId hors de l'espace", async () => {
    validateParent.mockResolvedValue({ ok: false, status: 404, error: "Dossier parent introuvable" });
    const res = await call([{ id: A, position: 0, parentId: P }]);
    expect(res.status).toBe(404);
    expect(validateParent).toHaveBeenCalledWith(expect.anything(), P, "s1");
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("refuse un document placé sous lui-même", async () => {
    const res = await call([{ id: A, position: 0, parentId: A }]);
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });
});
