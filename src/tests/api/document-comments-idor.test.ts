/**
 * IDOR sur /api/documents/[id]/comments : PATCH et DELETE doivent borner le
 * commentaire au document de l'URL (404 sinon), pas seulement vérifier l'accès
 * au document auquel le commentaire appartient réellement.
 */
import "@/lib/db/schema";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { req, UID, UID2 } from "./helpers-schema-tranche2";

const DOC_URL = "55555555-5555-4555-8555-555555555555";
const DOC_OTHER = "66666666-6666-4666-8666-666666666666";
const h = vi.hoisted(() => ({ writes: 0, n: 0, comment: null as unknown }));

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "44444444-4444-4444-8444-444444444444", name: "u", globalRole: "admin" })),
}));
vi.mock("@/lib/auth/check-access", () => ({
  checkDocumentEditAccess: vi.fn(async () => true),
  checkDocumentViewAccess: vi.fn(async () => true),
}));
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn() }));
vi.mock("drizzle-orm", async (importOriginal) => {
  const o = await importOriginal<typeof import("drizzle-orm")>();
  return { ...o, and: (...c: unknown[]) => ({ __and: c }) };
});
vi.mock("@/lib/db", () => {
  // La ligne rendue dépend du filtre : le commentaire n'est trouvé que si la
  // requête le borne au document de l'URL (clause `and`) ou n'a aucun filtre de document.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain = (kind: string): any => {
    let boundToUrlDoc = false;
    let hasAnd = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const self: any = {
      where: (w: unknown) => {
        hasAnd = typeof w === "object" && w !== null && "__and" in (w as object);
        boundToUrlDoc = hasAnd;
        return self;
      },
      then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => {
        if (kind === "write") h.writes += 1;
        const c = h.comment as { documentId: string } | null;
        const rows =
          kind === "comment"
            ? c && (!boundToUrlDoc || c.documentId === "55555555-5555-4555-8555-555555555555")
              ? [c]
              : []
            : kind === "doc"
              ? [{ spaceId: "s" }]
              : [];
        return Promise.resolve(rows).then(r, j);
      },
    };
    for (const m of ["from", "set", "values", "limit", "returning", "orderBy", "innerJoin"]) self[m] = () => self;
    return self;
  };
  return {
    db: {
      select: () => chain(++h.n % 2 === 1 ? "comment" : "doc"),
      update: () => chain("write"),
      delete: () => chain("write"),
      insert: () => chain("write"),
    },
  };
});

const ctx = { params: Promise.resolve({ id: DOC_URL }) };

beforeEach(() => {
  h.writes = 0;
  h.n = 0;
  h.comment = {
    id: UID,
    documentId: DOC_OTHER,
    userId: "44444444-4444-4444-8444-444444444444",
    content: "c",
  };
});

describe("/api/documents/[id]/comments : commentaire d'un autre document", () => {
  it("PATCH rend 404 sans écrire", async () => {
    const { PATCH } = await import("@/app/api/documents/[id]/comments/route");
    const res = await PATCH(req("/x", "PATCH", { commentId: UID, resolved: true }), ctx);
    expect(res.status).toBe(404);
    expect(h.writes).toBe(0);
  });
  it("DELETE rend 404 sans écrire", async () => {
    const { DELETE } = await import("@/app/api/documents/[id]/comments/route");
    const res = await DELETE(req("/x", "DELETE", { commentId: UID }), ctx);
    expect(res.status).toBe(404);
    expect(h.writes).toBe(0);
  });
});

describe("/api/documents/[id]/comments : commentaire du bon document", () => {
  beforeEach(() => {
    h.comment = { id: UID, documentId: DOC_URL, userId: "44444444-4444-4444-8444-444444444444", content: "c" };
  });
  it("PATCH réussit", async () => {
    const { PATCH } = await import("@/app/api/documents/[id]/comments/route");
    const res = await PATCH(req("/x", "PATCH", { commentId: UID, resolved: true }), ctx);
    expect(res.status).toBe(200);
    expect(h.writes).toBe(1);
  });
  it("DELETE réussit", async () => {
    const { DELETE } = await import("@/app/api/documents/[id]/comments/route");
    const res = await DELETE(req("/x", "DELETE", { commentId: UID }), ctx);
    expect(res.status).toBe(200);
    expect(h.writes).toBe(1);
  });
});
void UID2;
