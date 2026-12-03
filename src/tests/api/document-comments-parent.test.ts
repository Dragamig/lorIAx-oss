/**
 * POST /api/documents/[id]/comments : `parentId` doit appartenir au document de
 * l'URL (même classe d'IDOR que PATCH et DELETE). Un parent d'un autre document
 * est refusé en 404, sans insertion ni notification.
 */
import "@/lib/db/schema";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getTableName } from "drizzle-orm";
import { req, UID } from "./helpers-schema-tranche2";

const DOC_URL = "55555555-5555-4555-8555-555555555555";
const DOC_OTHER = "66666666-6666-4666-8666-666666666666";
const USER = "44444444-4444-4444-8444-444444444444";
const h = vi.hoisted(() => ({ inserts: 0, notifs: 0, parentDoc: "" }));

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "44444444-4444-4444-8444-444444444444", name: "u", globalRole: "admin" })),
}));
vi.mock("@/lib/auth/check-access", () => ({
  checkDocumentEditAccess: vi.fn(async () => true),
  checkDocumentViewAccess: vi.fn(async () => true),
}));
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => { h.notifs += 1; }) }));
vi.mock("drizzle-orm", async (importOriginal) => {
  const o = await importOriginal<typeof import("drizzle-orm")>();
  return { ...o, and: (...c: unknown[]) => ({ __and: c }) };
});

function contains(node: unknown, needle: string, seen = new Set<unknown>()): boolean {
  if (node === needle) return true;
  if (!node || typeof node !== "object" || seen.has(node)) return false;
  seen.add(node);
  return Object.values(node as object).some((v) => contains(v, needle, seen));
}

vi.mock("@/lib/db", async () => {
  const { getTableName } = await import("drizzle-orm");
  return {
    db: {
      select: () => {
        let table = "";
        let bound = false;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const self: any = {
          from: (t: never) => { table = getTableName(t); return self; },
          where: (w: unknown) => { bound = contains(w, "55555555-5555-4555-8555-555555555555"); return self; },
          then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => {
            let rows: unknown[] = [];
            if (table === "documents") rows = [{ spaceId: "s", title: "t", createdBy: "44444444-4444-4444-8444-444444444444" }];
            if (table === "document_comments") {
              // Le parent n'est trouvé que si la requête le borne au document de l'URL.
              const inUrlDoc = h.parentDoc === "55555555-5555-4555-8555-555555555555";
              rows = !bound || inUrlDoc ? [{ id: "33333333-3333-4333-8333-333333333333", userId: "77777777-7777-4777-8777-777777777777" }] : [];
            }
            return Promise.resolve(rows).then(r, j);
          },
        };
        for (const m of ["limit", "orderBy", "innerJoin"]) self[m] = () => self;
        return self;
      },
      insert: () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const self: any = {
          values: () => { h.inserts += 1; return self; },
          returning: () => self,
          then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => Promise.resolve([{ id: "c1" }]).then(r, j),
        };
        return self;
      },
    },
  };
});

const ctx = { params: Promise.resolve({ id: DOC_URL }) };

beforeEach(() => {
  h.inserts = 0;
  h.notifs = 0;
});

describe("POST commentaire : parentId", () => {
  it("parent d'un autre document : 404, ni insertion ni notification", async () => {
    h.parentDoc = DOC_OTHER;
    const { POST } = await import("@/app/api/documents/[id]/comments/route");
    const res = await POST(req("/x", "POST", { content: "hameçon", parentId: UID }), ctx);
    expect(res.status).toBe(404);
    expect(h.inserts).toBe(0);
    expect(h.notifs).toBe(0);
  });
  it("parent du même document : 201 et notification de l'auteur du parent", async () => {
    h.parentDoc = DOC_URL;
    const { POST } = await import("@/app/api/documents/[id]/comments/route");
    const res = await POST(req("/x", "POST", { content: "ok", parentId: UID }), ctx);
    expect(res.status).toBe(201);
    expect(h.inserts).toBe(1);
    expect(h.notifs).toBe(1);
  });
  it("sans parent : 201", async () => {
    h.parentDoc = DOC_OTHER;
    const { POST } = await import("@/app/api/documents/[id]/comments/route");
    const res = await POST(req("/x", "POST", { content: "ok" }), ctx);
    expect(res.status).toBe(201);
  });
});
void getTableName;
void USER;
