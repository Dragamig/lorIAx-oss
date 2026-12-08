/**
 * Cloisonnement multi-tenant — /api/templates/[id] (GET/PATCH/DELETE)
 *
 * Un modèle attaché à l'espace d'une autre organisation ne doit jamais être
 * lisible ni modifiable/supprimable : 404 (fail-closed), jamais 200/403.
 * Un modèle global (isGlobal) est borné à son organisation (R5) : l'org A ne
 * lit, ne modifie ni ne supprime le modèle global de l'org B.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

let selectResult: unknown[] = [];
let returningResult: unknown[] = [];

const makeChainableMock = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(selectResult).then(resolve, reject),
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    returning: vi.fn(() => Promise.resolve(returningResult)),
  };
  return self;
};

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn().mockResolvedValue({
    id: "user-a",
    name: "Alice",
    email: "alice@org-a.com",
    globalRole: "admin",
    capabilities: [],
  }),
}));

vi.mock("@/lib/auth/check-access", () => ({
  getAccessibleSpaceIds: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/org/get-request-org", () => ({
  getRequestOrgId: vi.fn().mockResolvedValue("org-a"),
}));

vi.mock("@/lib/templates/builtin", () => ({
  getBuiltinTemplateById: vi.fn().mockReturnValue(null),
}));

vi.mock("@/lib/db", () => ({
  db: makeChainableMock(),
}));

import { getSessionUser } from "@/lib/auth/get-user";
import { getAccessibleSpaceIds } from "@/lib/auth/check-access";
import { getRequestOrgId } from "@/lib/org/get-request-org";

const mockOrg = vi.mocked(getRequestOrgId);
const mockUser = vi.mocked(getSessionUser);
const mockAccessible = vi.mocked(getAccessibleSpaceIds);

const TEMPLATE_ORG_B = {
  id: "tmpl-1",
  name: "Modèle org B",
  category: "doc",
  isGlobal: false,
  organizationId: "org-b",
  spaceId: "space-org-b",
  createdBy: "user-b",
};
const TEMPLATE_GLOBAL = { ...TEMPLATE_ORG_B, id: "tmpl-g", organizationId: "org-a", isGlobal: true, spaceId: null };
const TEMPLATE_ORG_A = { ...TEMPLATE_ORG_B, id: "tmpl-a", organizationId: "org-a", spaceId: "space-org-a" };
const TEMPLATE_GLOBAL_ORG_B = { ...TEMPLATE_GLOBAL, id: "tmpl-gb", organizationId: "org-b" };

beforeEach(() => {
  vi.clearAllMocks();
  selectResult = [];
  returningResult = [];
  mockUser.mockResolvedValue({
    id: "user-a", name: "Alice", email: "alice@org-a.com",
    globalRole: "admin", capabilities: [],
  } as never);
  mockAccessible.mockResolvedValue([]);
  mockOrg.mockResolvedValue("org-a");
});

const req = (m: string) =>
  new NextRequest("http://localhost/api/templates/tmpl-1", { method: m });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("GET /api/templates/[id] — cloisonnement", () => {
  it("404 si le modèle appartient à l'espace d'une autre org", async () => {
    selectResult = [TEMPLATE_ORG_B];
    mockAccessible.mockResolvedValue([]); // aucun espace accessible
    const { GET } = await import("@/app/api/templates/[id]/route");
    const res = await GET(req("GET") as never, ctx("tmpl-1"));
    expect(res.status).toBe(404);
  });

  it("404 pour le modèle global d'une autre organisation", async () => {
    selectResult = [TEMPLATE_GLOBAL_ORG_B];
    const { GET } = await import("@/app/api/templates/[id]/route");
    const res = await GET(req("GET") as never, ctx("tmpl-gb"));
    expect(res.status).toBe(404);
  });

  it("404 si l'organisation de la requête n'est pas résolue", async () => {
    selectResult = [TEMPLATE_GLOBAL];
    mockOrg.mockResolvedValue(null);
    const { GET } = await import("@/app/api/templates/[id]/route");
    const res = await GET(req("GET") as never, ctx("tmpl-g"));
    expect(res.status).toBe(404);
  });

  it("200 pour un modèle global de la même organisation", async () => {
    selectResult = [TEMPLATE_GLOBAL];
    const { GET } = await import("@/app/api/templates/[id]/route");
    const res = await GET(req("GET") as never, ctx("tmpl-g"));
    expect(res.status).toBe(200);
  });

  it("200 pour un modèle d'un espace accessible dans l'org courante", async () => {
    selectResult = [TEMPLATE_ORG_A];
    mockAccessible.mockResolvedValue(["space-org-a"]);
    const { GET } = await import("@/app/api/templates/[id]/route");
    const res = await GET(req("GET") as never, ctx("tmpl-a"));
    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/templates/[id] — cloisonnement", () => {
  it("404 si le modèle appartient à une autre org (pas d'écriture)", async () => {
    selectResult = [TEMPLATE_ORG_B];
    returningResult = [TEMPLATE_ORG_B]; // sans garde org, l'update réussirait (200)
    mockAccessible.mockResolvedValue([]);
    const { PATCH } = await import("@/app/api/templates/[id]/route");
    const r = new NextRequest("http://localhost/api/templates/tmpl-1", {
      method: "PATCH",
      body: JSON.stringify({ name: "hack" }),
    });
    const res = await PATCH(r as never, ctx("tmpl-1"));
    expect(res.status).toBe(404);
  });
});

describe("PATCH/DELETE : modèle global d'une autre organisation", () => {
  it("404 en PATCH et en DELETE", async () => {
    selectResult = [TEMPLATE_GLOBAL_ORG_B];
    returningResult = [TEMPLATE_GLOBAL_ORG_B];
    const { PATCH, DELETE } = await import("@/app/api/templates/[id]/route");
    const r = new NextRequest("http://localhost/api/templates/tmpl-gb", {
      method: "PATCH",
      body: JSON.stringify({ name: "hack" }),
    });
    expect((await PATCH(r as never, ctx("tmpl-gb"))).status).toBe(404);
    expect((await DELETE(req("DELETE") as never, ctx("tmpl-gb"))).status).toBe(404);
  });
});

describe("DELETE /api/templates/[id] — cloisonnement", () => {
  it("404 si le modèle appartient à une autre org (pas de suppression)", async () => {
    selectResult = [TEMPLATE_ORG_B];
    returningResult = [TEMPLATE_ORG_B]; // sans garde org, la suppression réussirait (200)
    mockAccessible.mockResolvedValue([]);
    const { DELETE } = await import("@/app/api/templates/[id]/route");
    const res = await DELETE(req("DELETE") as never, ctx("tmpl-1"));
    expect(res.status).toBe(404);
  });
});

describe("modèles système : lecture seule", () => {
  const SYSTEM = { ...TEMPLATE_GLOBAL, id: "tmpl-s", organizationId: null, isSystem: true };

  it("GET : 200 depuis n'importe quelle organisation", async () => {
    selectResult = [SYSTEM];
    const { GET } = await import("@/app/api/templates/[id]/route");
    const res = await GET(req("GET") as never, ctx("tmpl-s"));
    expect(res.status).toBe(200);
  });

  it("PATCH : 403 même pour un admin d'organisation, sans écriture", async () => {
    selectResult = [SYSTEM];
    returningResult = [SYSTEM];
    const { PATCH } = await import("@/app/api/templates/[id]/route");
    const res = await PATCH(
      new NextRequest("http://localhost/api/templates/tmpl-s", {
        method: "PATCH",
        body: JSON.stringify({ name: "x" }),
        headers: { "content-type": "application/json" },
      }) as never,
      ctx("tmpl-s")
    );
    expect(res.status).toBe(403);
  });

  it("DELETE : 403 même pour un admin d'organisation", async () => {
    selectResult = [SYSTEM];
    returningResult = [SYSTEM];
    const { DELETE } = await import("@/app/api/templates/[id]/route");
    const res = await DELETE(req("DELETE") as never, ctx("tmpl-s"));
    expect(res.status).toBe(403);
  });
});
