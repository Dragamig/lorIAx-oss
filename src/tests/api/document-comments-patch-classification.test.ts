/**
 * ASVS R7 : PATCH /api/documents/[id]/comments applique le plafond de
 * classification (checkDocumentViewAccess), y compris pour l'auteur du
 * commentaire. DELETE est couvert par document-comments-delete-access.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

let commentRows: unknown[] = [];
let docRows: unknown[] = [];
let selectCall = 0;
const updateWhere = vi.fn(() => Promise.resolve([]));
const set = vi.fn(() => ({ where: updateWhere }));

const makeChainableMock = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => {
      selectCall += 1;
      return self;
    }),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn(() => Promise.resolve(selectCall === 1 ? commentRows : docRows)),
    update: vi.fn(() => ({ set })),
  };
  return self;
};

vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/auth/check-access", () => ({
  checkDocumentViewAccess: vi.fn(),
  checkDocumentEditAccess: vi.fn(),
}));
vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/db", () => ({ db: makeChainableMock() }));

import { getSessionUser } from "@/lib/auth/get-user";
import { checkDocumentViewAccess, checkDocumentEditAccess } from "@/lib/auth/check-access";

const CID = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id: "doc-1" }) };
const req = (body: unknown) =>
  new NextRequest("http://localhost/api/documents/doc-1/comments", {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  selectCall = 0;
  commentRows = [{ id: CID, documentId: "doc-1", userId: "author" }];
  docRows = [{ spaceId: "space-1" }];
  vi.mocked(getSessionUser).mockResolvedValue({
    id: "author",
    name: "author",
    email: "a@org-a.com",
    globalRole: "user",
  } as never);
  vi.mocked(checkDocumentViewAccess).mockResolvedValue(true);
  vi.mocked(checkDocumentEditAccess).mockResolvedValue(true);
});

describe("PATCH /api/documents/[id]/comments, classification", () => {
  it("refuse 403 à l'auteur sous le niveau de classification, sans écriture", async () => {
    vi.mocked(checkDocumentViewAccess).mockResolvedValue(false);
    const { PATCH } = await import("@/app/api/documents/[id]/comments/route");
    const res = await PATCH(req({ commentId: CID, content: "modifié" }), ctx);
    expect(res.status).toBe(403);
    expect(set).not.toHaveBeenCalled();
  });

  it("refuse 403 la résolution quand la lecture du document est refusée", async () => {
    vi.mocked(checkDocumentViewAccess).mockResolvedValue(false);
    const { PATCH } = await import("@/app/api/documents/[id]/comments/route");
    const res = await PATCH(req({ commentId: CID, resolved: true }), ctx);
    expect(res.status).toBe(403);
    expect(set).not.toHaveBeenCalled();
  });

  it("autorise l'auteur quand lecture et édition sont accordées", async () => {
    const { PATCH } = await import("@/app/api/documents/[id]/comments/route");
    const res = await PATCH(req({ commentId: CID, content: "ok" }), ctx);
    expect(res.status).toBe(200);
    expect(set).toHaveBeenCalled();
    expect(checkDocumentViewAccess).toHaveBeenCalledWith(
      expect.objectContaining({ id: "author" }),
      "space-1",
      "doc-1"
    );
  });
});
