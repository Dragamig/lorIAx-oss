import { describe, it, expect } from "vitest";
import {
  apiEditorSchema,
  API_ALLOWED_NODES,
  API_REJECTED_BLOCKS,
} from "../api-schema";

const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

describe("apiEditorSchema", () => {
  it("accepte un doc avec heading, paragraph, calloutBlock, details, table, taskList, image, chartBlock", () => {
    const doc = apiEditorSchema.nodeFromJSON({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Titre" }] },
        p("Texte"),
        { type: "calloutBlock", attrs: { calloutType: "warning", emoji: "⚠️" }, content: [p("Attention")] },
        {
          type: "details",
          content: [
            { type: "detailsSummary", content: [{ type: "text", text: "Résumé" }] },
            { type: "detailsContent", content: [p("Contenu")] },
          ],
        },
        {
          type: "table",
          content: [
            { type: "tableRow", content: [{ type: "tableHeader", content: [p("A")] }] },
            { type: "tableRow", content: [{ type: "tableCell", content: [p("1")] }] },
          ],
        },
        { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p("Fait")] }] },
        { type: "image", attrs: { src: "https://example.com/a.png", alt: "a" } },
        { type: "chartBlock", attrs: { chartType: "bar", data: "[]" } },
      ],
    });
    expect(() => doc.check()).not.toThrow();
  });

  it("expose les marks bold italic code link strike underline", () => {
    expect(Object.keys(apiEditorSchema.marks).sort()).toEqual(
      ["bold", "code", "italic", "link", "strike", "underline"].sort(),
    );
  });

  it("n'inclut aucun bloc de API_REJECTED_BLOCKS", () => {
    const names = Object.keys(apiEditorSchema.nodes);
    for (const rejected of API_REJECTED_BLOCKS) {
      expect(names).not.toContain(rejected);
    }
    expect(API_REJECTED_BLOCKS).toEqual(
      expect.arrayContaining([
        "designBlock", "spreadsheetBlock", "whiteboardBlock",
        "mindmapBlock", "mapBlock", "calendarBlock", "chronoBlock",
        "presentationBlock", "videoEditorBlock", "meetingBlock", "syncedBlock",
        "buttonBlock", "fileBlock",
      ]),
    );
  });

  it("databaseBlock est un nœud du schéma API", () => {
    expect(Object.keys(apiEditorSchema.nodes)).toContain("databaseBlock");
    expect(API_REJECTED_BLOCKS).not.toContain("databaseBlock");
  });

  it("API_ALLOWED_NODES correspond aux nœuds du schéma", () => {
    expect([...API_ALLOWED_NODES].sort()).toEqual(Object.keys(apiEditorSchema.nodes).sort());
  });

  // Les extensions de l'éditeur importent React et des node views : liste figée
  // issue de loriax-app/tmp/api-blocs-investigation.md (Task 0).
  it("noms et attrs identiques à l'éditeur", () => {
    const frozen: Record<string, string[]> = {
      heading: ["level"],
      orderedList: ["start", "type"],
      taskItem: ["checked", "nodeId", "assigneeId", "assigneeName", "status"],
      blockquote: ["author"],
      codeBlock: ["language"],
      calloutBlock: ["calloutType", "emoji"],
      details: ["open"],
      table: ["tablePreset"],
      tableCell: ["colspan", "rowspan", "colwidth"],
      tableHeader: ["colspan", "rowspan", "colwidth"],
      image: ["src", "alt", "title"],
      chartBlock: ["chartType", "title", "data", "columns", "labelKey", "colors", "dataSource"],
    };
    for (const [name, attrs] of Object.entries(frozen)) {
      const type = apiEditorSchema.nodes[name];
      expect(type, name).toBeDefined();
      expect(Object.keys(type.spec.attrs ?? {}).sort(), name).toEqual([...attrs].sort());
    }
    for (const name of ["calloutBlock", "details", "detailsSummary", "detailsContent", "chartBlock", "taskList", "taskItem"]) {
      expect(apiEditorSchema.nodes[name], name).toBeDefined();
    }
  });
});
