import { describe, expect, it } from "vitest";
import { prosemirrorJsonToMarkdown } from "../prosemirror-markdown";

const doc = (level: unknown) => ({
  type: "doc",
  content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text: "T" }] }],
});

describe("prosemirrorJsonToMarkdown heading level", () => {
  it("borne le niveau à 6", () => {
    expect(prosemirrorJsonToMarkdown(doc(1e9))).toContain("###### T");
    expect(prosemirrorJsonToMarkdown(doc(1e9))).not.toContain("####### ");
  });
  it("retombe à 1 sur une valeur invalide", () => {
    expect(prosemirrorJsonToMarkdown(doc("abc"))).toContain("# T");
    expect(prosemirrorJsonToMarkdown(doc(-5))).toContain("# T");
  });
});
