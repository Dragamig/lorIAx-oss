import { describe, it, expect } from "vitest";
import { isDesignTemplateInOrg } from "../org-scope";

describe("isDesignTemplateInOrg", () => {
  it("visible dans l'organisation propriétaire", () => {
    expect(isDesignTemplateInOrg({ organizationId: "org-a" }, "org-a")).toBe(true);
  });
  it("invisible depuis une autre organisation", () => {
    expect(isDesignTemplateInOrg({ organizationId: "org-a" }, "org-b")).toBe(false);
  });
  it("non rattaché ou organisation non résolue : refus", () => {
    expect(isDesignTemplateInOrg({ organizationId: null }, "org-a")).toBe(false);
    expect(isDesignTemplateInOrg({ organizationId: "org-a" }, null)).toBe(false);
    expect(isDesignTemplateInOrg({ organizationId: null, isSystem: true }, null)).toBe(false);
  });
  it("un modèle système est visible de toute organisation résolue", () => {
    expect(isDesignTemplateInOrg({ organizationId: null, isSystem: true }, "org-x")).toBe(true);
  });
});
