import { describe, it, expect, vi, beforeEach } from "vitest";

const rows: unknown[][] = [];
vi.mock("@/lib/db", () => {
  const self: Record<string, unknown> = {};
  self.select = () => self;
  self.from = () => self;
  self.where = () => self;
  self.limit = async () => rows.shift() ?? [];
  return { db: self };
});
vi.mock("@/lib/db/schema", () => ({ templates: {}, spaces: {} }));
vi.mock("drizzle-orm", () => ({ eq: vi.fn() }));
vi.mock("@/lib/templates/builtin", () => ({ getBuiltinTemplateById: vi.fn() }));

import { instantiateTemplate, TemplateNotFoundError } from "../instantiate";

const tpl = (over: object) => ({
  id: "t", name: "M", isGlobal: true, organizationId: "org-b", spaceId: null,
  content: { markdown: "SECRET" }, ...over,
});

beforeEach(() => { rows.length = 0; });

describe("instantiateTemplate : cloisonnement par organisation", () => {
  it("refuse le modèle global d'une autre organisation", async () => {
    rows.push([tpl({})], [{ organizationId: "org-a" }]);
    await expect(instantiateTemplate("t", {} as never, { spaceId: "s" })).rejects.toBeInstanceOf(TemplateNotFoundError);
  });

  it("refuse sans espace cible (fail-closed)", async () => {
    rows.push([tpl({ organizationId: "org-a" })]);
    await expect(instantiateTemplate("t", {} as never, {})).rejects.toBeInstanceOf(TemplateNotFoundError);
  });

  it("refuse un modèle non rattaché (organization_id NULL)", async () => {
    rows.push([tpl({ organizationId: null })], [{ organizationId: "org-a" }]);
    await expect(instantiateTemplate("t", {} as never, { spaceId: "s" })).rejects.toBeInstanceOf(TemplateNotFoundError);
  });

  it("accepte le modèle global de la même organisation", async () => {
    rows.push([tpl({ organizationId: "org-a" })], [{ organizationId: "org-a" }]);
    const r = await instantiateTemplate("t", {} as never, { spaceId: "s" });
    expect(r.markdown).toBe("SECRET");
  });
});
