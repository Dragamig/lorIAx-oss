import { describe, it, expect } from "vitest";
import { isOfflineCacheable } from "./offline-policy";

describe("isOfflineCacheable", () => {
  it("accepte public et internal", () => {
    expect(isOfflineCacheable("public")).toBe(true);
    expect(isOfflineCacheable("internal")).toBe(true);
  });
  it("refuse confidential, secret et un niveau inconnu", () => {
    expect(isOfflineCacheable("confidential")).toBe(false);
    expect(isOfflineCacheable("secret")).toBe(false);
    expect(isOfflineCacheable("top-secret")).toBe(false);
  });
  it("assimile l'absence de niveau à internal", () => {
    expect(isOfflineCacheable(null)).toBe(true);
    expect(isOfflineCacheable(undefined)).toBe(true);
  });
});
