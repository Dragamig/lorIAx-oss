import { describe, it, expect } from "vitest";
import { deriveTitle } from "../title";

describe("deriveTitle", () => {
  it("normalise espaces et retours ligne", () => {
    expect(deriveTitle("  bonjour \n\n  le   monde\t!  ")).toBe("bonjour le monde !");
  });
  it("coupe à 60 points de code exactement", () => {
    expect(Array.from(deriveTitle("a".repeat(100)))).toHaveLength(60);
  });
  it("ne produit jamais de surrogate orphelin", () => {
    const t = deriveTitle("👩‍👩‍👧".repeat(40));
    expect(Array.from(t).length).toBeLessThanOrEqual(60);
    expect(t).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(deriveTitle("😀".repeat(70))).toBe("😀".repeat(60));
  });
  it("retire NUL, contrôles C0/C1 et marques bidi", () => {
    expect(deriveTitle("\u0000abc\u202Edef")).toBe("abcdef");
    expect(deriveTitle("a\u0001b\u007Fc\u0085d\u2066e\u2069f\u202Ag")).toBe("abcdefg");
    expect(deriveTitle("\u0000\u202E")).toBe("");
    expect(deriveTitle("a\tb\nc")).toBe("a b c");
  });
  it("renvoie une chaîne vide si vide", () => {
    expect(deriveTitle("")).toBe("");
    expect(deriveTitle(" \n\t ")).toBe("");
  });
});
