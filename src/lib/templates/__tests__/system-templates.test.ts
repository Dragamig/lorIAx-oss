import { describe, it, expect, vi, beforeEach } from "vitest";

const calls: { where: unknown[]; insert: unknown[]; update: unknown[] } = { where: [], insert: [], update: [] };
let existingRows: unknown[] = [];

vi.mock("@/lib/db", () => {
  const self: Record<string, unknown> = {};
  self.select = () => self;
  self.from = () => self;
  self.where = (w: unknown) => { calls.where.push(w); return self; };
  self.limit = async () => existingRows;
  self.update = () => self;
  self.set = (v: unknown) => { calls.update.push(v); return self; };
  self.insert = () => ({ values: async (v: unknown) => { calls.insert.push(v); } });
  return { db: self };
});
vi.mock("@/lib/db/schema", () => ({ templates: { name: "name", isSystem: "isSystem", id: "id" } }));
vi.mock("drizzle-orm", () => ({
  and: (...a: unknown[]) => ({ and: a }),
  eq: (c: unknown, v: unknown) => ({ eq: [c, v] }),
}));

import { isTemplateInOrg, isSystemTemplate } from "../org-scope";
import { upsertSystemTemplate } from "../seed-system";

const T = { name: "CRM", description: "d", icon: "i", category: "c", content: { markdown: "x" } };

beforeEach(() => {
  calls.where.length = calls.insert.length = calls.update.length = 0;
  existingRows = [];
});

describe("isTemplateInOrg : modèles système", () => {
  it("un modèle système est visible de toute organisation résolue", () => {
    expect(isTemplateInOrg({ organizationId: null, isSystem: true }, "org-x")).toBe(true);
  });
  it("mais pas sans organisation résolue", () => {
    expect(isTemplateInOrg({ organizationId: null, isSystem: true }, null)).toBe(false);
  });
  it("un modèle utilisateur sans organisation reste invisible (R5)", () => {
    expect(isTemplateInOrg({ organizationId: null, isSystem: false }, "org-x")).toBe(false);
    expect(isTemplateInOrg({ organizationId: null }, "org-x")).toBe(false);
    expect(isTemplateInOrg({ organizationId: "org-b", isSystem: false }, "org-a")).toBe(false);
  });
  it("isSystem est strict", () => {
    expect(isSystemTemplate({})).toBe(false);
    expect(isSystemTemplate({ isSystem: null })).toBe(false);
  });
});

describe("upsertSystemTemplate", () => {
  it("crée un modèle système sans organisation", async () => {
    expect(await upsertSystemTemplate(T, "admin")).toBe("created");
    expect(calls.insert[0]).toMatchObject({ organizationId: null, isSystem: true, isGlobal: true, createdBy: "admin" });
  });
  it("recherche et met à jour sur (nom, is_system), jamais sur le nom seul", async () => {
    existingRows = [{ id: "s1" }];
    expect(await upsertSystemTemplate(T, "admin")).toBe("updated");
    for (const w of calls.where) {
      expect(JSON.stringify(w)).toContain('{"eq":["isSystem",true]}');
    }
    expect(calls.where).toHaveLength(2);
    expect(calls.insert).toHaveLength(0);
  });
});
