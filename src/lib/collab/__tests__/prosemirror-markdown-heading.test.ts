import { describe, it, expect } from "vitest";
import { prosemirrorJsonToMarkdown } from "../prosemirror-markdown";

function heading(level?: unknown): string {
  const node: Record<string, unknown> = {
    type: "heading",
    content: [{ type: "text", text: "Titre" }],
  };
  if (level !== undefined) node.attrs = { level };
  return prosemirrorJsonToMarkdown({ type: "doc", content: [node] }).trim();
}

describe("prosemirrorJsonToMarkdown : niveau des titres", () => {
  it("conserve un niveau normal", () => {
    expect(heading(3)).toBe("### Titre");
  });

  it("borne un niveau énorme à 6", () => {
    expect(heading(1e9)).toBe("###### Titre");
    expect(heading(Infinity)).toBe("###### Titre");
  });

  it("ramène à 1 un niveau négatif, absent, nul ou non numérique", () => {
    expect(heading(-5)).toBe("# Titre");
    expect(heading()).toBe("# Titre");
    expect(heading(0)).toBe("# Titre");
    expect(heading("abc")).toBe("# Titre");
    expect(heading(NaN)).toBe("# Titre");
  });

  it("arrondit à l'entier inférieur un niveau décimal", () => {
    expect(heading(2.9)).toBe("## Titre");
  });
});
