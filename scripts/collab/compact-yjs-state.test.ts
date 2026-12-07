import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import { contentJsonToYjsState } from "@/lib/editor/json-to-yjs";
import { compactState, splitOptions } from "./compact-yjs-state";

const STORE = "__tiptap_position_migrations:root:default";

const CONTENT = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Titre" }] },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Du " },
        { type: "text", text: "gras", marks: [{ type: "bold" }] },
        { type: "text", text: " et un " },
        { type: "text", text: "lien", marks: [{ type: "link", attrs: { href: "https://exemple.fr" } }] },
      ],
    },
    {
      type: "bulletList",
      content: [
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "un" }] }] },
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "deux" }] }] },
      ],
    },
  ],
};

function bloated(entries: number): Uint8Array {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, contentJsonToYjsState(CONTENT as never));
  const map = doc.getMap(STORE);
  doc.transact(() => {
    for (let i = 0; i < entries; i++) map.set(`7:${i}`, { version: 1, client: 7, clock: i, seen: [1, 2, 3], transfers: [] });
  });
  return Y.encodeStateAsUpdate(doc);
}

describe("compactState", () => {
  it("reconstruit depuis le seul fragment, JSON identique, taille réduite", () => {
    const state = bloated(20_000);
    const orig = new Y.Doc();
    Y.applyUpdate(orig, state);
    const res = compactState(state);
    expect(res.status).toBe("would_compact");
    expect(res.migrationEntries).toBe(20_000);
    expect(res.bytesAfter).toBeLessThan(state.length / 50);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, res.next!);
    expect(yDocToProsemirrorJSON(doc, "default")).toEqual(yDocToProsemirrorJSON(orig, "default"));
    expect([...doc.share.keys()]).toEqual(["default"]);
  });

  it("ne trouve rien à gagner sur un état propre", () => {
    const res = compactState(contentJsonToYjsStateClean());
    expect(res.status).toBe("skip_clean");
    expect(res.next).toBeUndefined();
  });

  it("refuse un état portant une autre racine", () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, bloated(10));
    doc.getMap("donnees").set("a", 1);
    const res = compactState(Y.encodeStateAsUpdate(doc));
    expect(res.status).toBe("skip_unexpected_roots");
  });
});

function contentJsonToYjsStateClean(): Uint8Array {
  return contentJsonToYjsState(CONTENT as never);
}

describe("splitOptions", () => {
  it("lit les options propres et laisse le reste à parseMode", () => {
    const { rest, opts } = splitOptions([
      "--document",
      "6c98618b-0000-4000-8000-000000000000",
      "--min-idle-minutes=5",
      "--regen-markdown",
      "--apply",
      "--confirm-db",
      "loriax",
    ]);
    expect(opts.documentId).toBe("6c98618b-0000-4000-8000-000000000000");
    expect(opts.minIdleMinutes).toBe(5);
    expect(opts.regenMarkdown).toBe(true);
    expect(rest).toEqual(["--apply", "--confirm-db", "loriax"]);
  });

  it("refuse un identifiant qui n'est pas un UUID", () => {
    expect(() => splitOptions(["--document", "abc"])).toThrow();
  });
});
