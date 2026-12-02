import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  defaultOrgId: "org-default",
  member: true,
  rows: [] as Array<{ slug: string }>,
  throwOnDefault: false,
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => m.rows }) }) }),
  },
}));
vi.mock("@/lib/db/schema-org", () => ({ organizations: { id: "id", slug: "slug" } }));
vi.mock("./get-org-id", () => ({
  getDefaultOrgId: async () => {
    if (m.throwOnDefault) throw new Error("none");
    return m.defaultOrgId;
  },
}));
vi.mock("./resolve-request-org", () => ({ hasOrgMembershipRow: async () => m.member }));

import { getLeaveSectionSlug } from "./leave-section-slug";

beforeEach(() => {
  m.member = true;
  m.rows = [{ slug: "acme" }];
  m.throwOnDefault = false;
});

describe("getLeaveSectionSlug", () => {
  it("organisation isolee dont l'utilisateur est membre : slug reel", async () => {
    expect(await getLeaveSectionSlug("u1", "org-acme")).toBe("acme");
  });
  it("organisation par defaut : null, jamais de repli sur 'default'", async () => {
    m.rows = [{ slug: "default" }];
    expect(await getLeaveSectionSlug("u1", "org-default")).toBeNull();
  });
  it("sans ligne de membre : null", async () => {
    m.member = false;
    expect(await getLeaveSectionSlug("u1", "org-acme")).toBeNull();
  });
  it("organisation introuvable : null", async () => {
    m.rows = [];
    expect(await getLeaveSectionSlug("u1", "org-x")).toBeNull();
  });
  it("sans organisation ou sans utilisateur : null", async () => {
    expect(await getLeaveSectionSlug(null, "org-acme")).toBeNull();
    expect(await getLeaveSectionSlug("u1", null)).toBeNull();
  });
  it("erreur de resolution : null (jamais de rendu casse)", async () => {
    m.throwOnDefault = true;
    expect(await getLeaveSectionSlug("u1", "org-acme")).toBeNull();
  });
});
