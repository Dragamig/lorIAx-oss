import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiError } from "@/lib/api/response";

const access = vi.fn();
vi.mock("@/lib/api/auth-api", () => ({
  requireScope: (u: { scopes: string[] | null }, s: string) =>
    u.scopes === null || u.scopes.includes(s) ? null : apiError(`Scope manquant : ${s}`, 403),
}));
vi.mock("../api-access", () => ({ requireApiDatabaseAccess: (...a: unknown[]) => access(...a) }));

import { checkDatabaseBlocksAccess, collectDatabaseBlocks } from "../api-document-blocks";

const A = "11111111-1111-4111-8111-111111111111";
const SP = "33333333-3333-4333-8333-333333333333";
const B = "22222222-2222-4222-8222-222222222222";
const blk = (id: string) => ({ type: "databaseBlock", attrs: { databaseId: id, viewMode: "table" } });
const user = (scopes: string[] | null) => ({ id: "u1", orgId: "o1", scopes }) as never;

beforeEach(() => access.mockReset());

describe("collectDatabaseBlocks", () => {
  it("trouve les blocs imbriqués avec leur chemin", () => {
    const doc = {
      type: "doc",
      content: [blk(A), { type: "calloutBlock", content: [{ type: "paragraph" }, blk(B)] }],
    };
    expect(collectDatabaseBlocks(doc).map((b) => [b.databaseId, b.path])).toEqual([
      [A, "content.0"],
      [B, "content.1.content.1"],
    ]);
  });
});

describe("checkDatabaseBlocksAccess", () => {
  it("sans bloc : rien à contrôler, pas de scope exigé", async () => {
    expect(await checkDatabaseBlocksAccess(user(["documents:write"]), { type: "doc", content: [] }, SP)).toBeNull();
    expect(access).not.toHaveBeenCalled();
  });

  it("scope databases:read manquant : 403", async () => {
    const res = await checkDatabaseBlocksAccess(user(["documents:write"]), { type: "doc", content: [blk(A)] }, SP);
    expect(res?.status).toBe(403);
    expect((await res!.json()).error).toBe("Scope manquant : databases:read");
  });

  it("base accessible : null et databaseName réécrit avec le vrai nom", async () => {
    access.mockResolvedValue({ database: { name: "Candidatures", spaceId: SP } });
    const doc = { type: "doc", content: [blk(A)] };
    expect(await checkDatabaseBlocksAccess(user(["documents:write", "databases:read"]), doc, SP)).toBeNull();
    expect((doc.content[0].attrs as Record<string, unknown>).databaseName).toBe("Candidatures");
    expect(access).toHaveBeenCalledWith(expect.anything(), A, "viewer");
  });

  it("base inconnue, autre organisation ou sans accès : même 400 avec chemin", async () => {
    for (const status of [404, 403]) {
      access.mockResolvedValue({ error: apiError("x", status) });
      const res = await checkDatabaseBlocksAccess(
        user(null),
        { type: "doc", content: [{ type: "paragraph" }, blk(A)] },
        SP,
      );
      expect(res?.status).toBe(400);
      expect(await res!.json()).toEqual({
        success: false,
        error: "Base de données introuvable ou inaccessible",
        path: "content.1.attrs.databaseId",
      });
    }
  });

  it("contrôle chaque base distincte, une seule fois", async () => {
    access.mockResolvedValue({ database: { name: "N", spaceId: SP } });
    await checkDatabaseBlocksAccess(user(null), { type: "doc", content: [blk(A), blk(A), blk(B)] }, SP);
    expect(access).toHaveBeenCalledTimes(2);
  });

  it("400 au-delà de 20 bases distinctes, sans contrôle d'accès ; 20 passent", async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const many = (n: number) => ({ type: "doc", content: Array.from({ length: n }, (_, i) => blk(id(i))) });
    const res = await checkDatabaseBlocksAccess(user(null), many(21), SP);
    expect(res?.status).toBe(400);
    expect((await res!.json()).path).toBe("content.20.attrs.databaseId");
    expect(access).not.toHaveBeenCalled();
    access.mockResolvedValue({ database: { name: "N", spaceId: SP } });
    expect(await checkDatabaseBlocksAccess(user(null), many(20), SP)).toBeNull();
    // Le même id répété ne compte qu'une fois.
    const same = { type: "doc", content: Array.from({ length: 30 }, () => blk(A)) };
    expect(await checkDatabaseBlocksAccess(user(null), same, SP)).toBeNull();
  });

  it("refuse si une seule des bases est inaccessible", async () => {
    access.mockResolvedValueOnce({ database: { name: "N", spaceId: SP } }).mockResolvedValueOnce({ error: apiError("x", 404) });
    const res = await checkDatabaseBlocksAccess(user(null), { type: "doc", content: [blk(A), blk(B)] }, SP);
    expect(res?.status).toBe(400);
  });

  it("base d'un autre espace de la même organisation : même 400 avec chemin", async () => {
    access.mockResolvedValue({ database: { name: "Secrète", spaceId: "44444444-4444-4444-8444-444444444444" } });
    const doc = { type: "doc", content: [blk(A)] };
    const res = await checkDatabaseBlocksAccess(user(null), doc, SP);
    expect(res?.status).toBe(400);
    expect(await res!.json()).toEqual({
      success: false,
      error: "Base de données introuvable ou inaccessible",
      path: "content.0.attrs.databaseId",
    });
    expect((doc.content[0].attrs as Record<string, unknown>).databaseName).toBeUndefined();
  });

  it("base du même espace : acceptée", async () => {
    access.mockResolvedValue({ database: { name: "Locale", spaceId: SP } });
    expect(await checkDatabaseBlocksAccess(user(null), { type: "doc", content: [blk(A)] }, SP)).toBeNull();
  });
});
