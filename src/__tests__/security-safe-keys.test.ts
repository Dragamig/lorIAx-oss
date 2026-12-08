import { describe, it, expect } from "vitest";
import { safeAssign, safeSet, isForbiddenKey } from "@/lib/security/safe-keys";
import { interpolate } from "@/lib/automations/interpolate";

describe("clés interdites (ASVS 43)", () => {
  it("safeAssign ignore __proto__, constructor, prototype", () => {
    const evil = JSON.parse('{"__proto__":{"polluted":1},"constructor":"x","prototype":"y","ok":2}');
    const target: Record<string, unknown> = {};
    safeAssign(target, evil);
    expect(target).toEqual({ ok: 2 });
    expect(Object.getPrototypeOf(target)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("safeSet ignore une clé interdite", () => {
    const t: Record<string, unknown> = {};
    safeSet(t, "__proto__", { polluted: 1 });
    safeSet(t, "a", 1);
    expect(t).toEqual({ a: 1 });
    expect(Object.getPrototypeOf(t)).toBe(Object.prototype);
    expect(isForbiddenKey("constructor")).toBe(true);
  });

  it("les chemins pointés ne traversent pas les prototypes", () => {
    const out = interpolate("{{variables.x.constructor.name}}|{{variables.x.__proto__}}", {
      variables: { x: { a: 1 } },
    });
    expect(out).not.toContain("Object");
  });
});
