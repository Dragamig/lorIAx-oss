import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import { contentJsonToYjsState, contentJsonToPlainText } from "../json-to-yjs";
import { validateContentJson } from "../validate-content-json";

const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

const DOC = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Titre" }] },
    p("Texte"),
    { type: "calloutBlock", attrs: { calloutType: "warning", emoji: "⚠️" }, content: [p("Attention")] },
    {
      type: "details",
      attrs: { open: true },
      content: [
        { type: "detailsSummary", content: [{ type: "text", text: "Résumé" }] },
        { type: "detailsContent", content: [p("Contenu")] },
      ],
    },
    {
      type: "table",
      content: [
        { type: "tableRow", content: [{ type: "tableHeader", attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [p("A")] }] },
        { type: "tableRow", content: [{ type: "tableCell", attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [p("1")] }] },
      ],
    },
    {
      type: "taskList",
      content: [{ type: "taskItem", attrs: { checked: true }, content: [p("Fait")] }],
    },
    { type: "image", attrs: { src: "https://x.fr/a.png", alt: "a", title: null } },
    { type: "chartBlock", attrs: { chartType: "bar", title: "T", data: "[]", columns: "[]", labelKey: "label", dataSource: '{"type":"manual"}' } },
  ],
};

function roundTrip(json: Record<string, unknown>) {
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, contentJsonToYjsState(json));
  return ydoc;
}

describe("contentJsonToYjsState", () => {
  it("aller-retour : yDocToProsemirrorJSON(état) conserve les blocs riches", () => {
    const valid = validateContentJson(DOC);
    const back = yDocToProsemirrorJSON(roundTrip(valid), "default") as { content: Array<{ type: string; attrs?: Record<string, unknown> }> };
    expect(back.content.map((n) => n.type)).toEqual(
      (valid.content as Array<{ type: string }>).map((n) => n.type),
    );
    expect(back.content[0].attrs?.level).toBe(2);
    expect(back.content[2].attrs?.calloutType).toBe("warning");
    expect(JSON.stringify(back)).toContain("Résumé");
  });

  it("une tâche checked sans status sort en status done", () => {
    const back = yDocToProsemirrorJSON(roundTrip(validateContentJson(DOC)), "default") as { content: Array<{ type: string; content?: Array<{ attrs?: Record<string, unknown> }> }> };
    const list = back.content.find((n) => n.type === "taskList");
    expect(list?.content?.[0].attrs?.status).toBe("done");
  });

  it("un databaseBlock validé ressort avec son databaseId", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const valid = validateContentJson({
      type: "doc",
      content: [p("a"), { type: "databaseBlock", attrs: { databaseId: id, viewMode: "kanban", databaseName: "Candidatures" } }],
    });
    const back = yDocToProsemirrorJSON(roundTrip(valid), "default") as { content: Array<{ type: string; attrs?: Record<string, unknown> }> };
    expect(back.content[1].type).toBe("databaseBlock");
    expect(back.content[1].attrs?.databaseId).toBe(id);
    expect(back.content[1].attrs?.viewMode).toBe("kanban");
  });

  it("le fragment s'appelle default", () => {
    const ydoc = roundTrip(validateContentJson(DOC));
    expect(ydoc.getXmlFragment("default").length).toBeGreaterThan(0);
    expect(ydoc.getXmlFragment("prosemirror").length).toBe(0);
  });
});

describe("contentJsonToPlainText", () => {
  it("renvoie le texte brut, blocs séparés par un saut de ligne", () => {
    const t = contentJsonToPlainText(DOC);
    expect(t).toContain("Titre\nTexte");
    expect(t).not.toContain("#");
    expect(t).not.toContain("<");
  });
});
