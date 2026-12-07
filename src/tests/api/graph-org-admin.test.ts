/**
 * Graphe : la vue « toute l'organisation » est réservée à ses vrais
 * administrateurs (isOrgAdministrator). Un admin d'un autre tenant, ouvert sur
 * le tenant mutualisé par le seul raccourci d'accès, ne voit que ses espaces.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const dbSelect = vi.fn();
const rows = [{ id: "d1", title: "Secret", spaceId: "s-secret", slug: "x" }];
const chain: Record<string, unknown> = {};
for (const k of ["from", "innerJoin", "where", "limit"]) chain[k] = () => chain;
chain.offset = async () => rows;
// Links query ends at where(): awaited directly, no link here.
chain.then = (resolve: (v: unknown[]) => void) => resolve([]);
vi.mock("@/lib/db", () => ({ db: { select: (...a: unknown[]) => (dbSelect(...a), chain) } }));
vi.mock("@/lib/db/schema", () => ({ documents: {}, documentLinks: {}, spaces: {} }));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), inArray: vi.fn(), or: vi.fn(), and: vi.fn() }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => ({ id: "a1", globalRole: "admin" }) }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: async () => "org-defaut" }));
const accessible = vi.fn();
vi.mock("@/lib/auth/check-access", () => ({ getAccessibleSpaceIds: (...a: unknown[]) => accessible(...a) }));
const orgAdmin = vi.fn();
vi.mock("@/lib/auth/org-admin", () => ({ isOrgAdministrator: (...a: unknown[]) => orgAdmin(...a) }));

import { GET } from "@/app/api/graph/route";

const call = () => GET(new NextRequest("http://x/api/graph"));

describe("GET /api/graph : administration bornée à l'organisation", () => {
  beforeEach(() => {
    dbSelect.mockClear();
    accessible.mockReset();
    orgAdmin.mockReset();
  });

  it("admin global sans appartenance : seulement ses espaces, ici aucun", async () => {
    orgAdmin.mockResolvedValue(false);
    accessible.mockResolvedValue([]);
    const res = await call();
    expect(await res.json()).toEqual({ nodes: [], edges: [], hasMore: false });
    expect(orgAdmin).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }), "org-defaut");
    expect(dbSelect).not.toHaveBeenCalled();
  });

  it("administrateur réel de l'organisation : graphe de toute l'organisation", async () => {
    orgAdmin.mockResolvedValue(true);
    const res = await call();
    const body = await res.json();
    expect(body.nodes.map((n: { id: string }) => n.id)).toEqual(["d1"]);
    expect(accessible).not.toHaveBeenCalled();
  });
});
