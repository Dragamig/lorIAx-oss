/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect } from "vitest";
import {
  validateContentJson,
  ContentJsonError,
  MAX_CONTENT_JSON_BYTES,
  MAX_CONTENT_JSON_DEPTH,
} from "../validate-content-json";

const p = (text?: string) => ({
  type: "paragraph",
  ...(text ? { content: [{ type: "text", text }] } : {}),
});
const doc = (...content: unknown[]) => ({ type: "doc", content });

function err(input: unknown): ContentJsonError {
  try {
    validateContentJson(input);
  } catch (e) {
    expect(e).toBeInstanceOf(ContentJsonError);
    return e as ContentJsonError;
  }
  throw new Error("aucune erreur levée");
}

describe("validateContentJson", () => {
  it("accepte un doc minimal", () => {
    const input = { type: "doc", content: [{ type: "paragraph" }] };
    expect(validateContentJson(input)).toEqual(input);
  });

  it("rejette un nœud inconnu avec chemin", () => {
    const e = err(doc(p("a"), { type: "fooBlock" }));
    expect(e.path).toBe("content.1.type");
  });

  it("rejette un bloc non pris en charge avec message", () => {
    const e = err(doc({ type: "designBlock" }));
    expect(e.message).toContain("non pris en charge");
    expect(e.path).toBe("content.0.type");
  });

  describe("databaseBlock", () => {
    const DB = "11111111-1111-4111-8111-111111111111";
    const block = (attrs?: Record<string, unknown>) => ({ type: "databaseBlock", ...(attrs ? { attrs } : {}) });

    it("accepte uuid + table ou kanban, viewMode par défaut table", () => {
      const out = validateContentJson(doc(block({ databaseId: DB, viewMode: "kanban" }), block({ databaseId: DB }))) as any;
      expect(out.content[0].attrs).toEqual({ databaseId: DB, viewMode: "kanban" });
      expect(out.content[1].attrs).toEqual({ databaseId: DB, viewMode: "table" });
    });

    it("retire intent, readOnly, tri et filtre locaux", () => {
      const out = validateContentJson(
        doc(block({ databaseId: DB, intent: "x", readOnly: true, localSorts: "[]", localFilters: "[]", databaseName: "N" })),
      ) as any;
      expect(out.content[0].attrs).toEqual({ databaseId: DB, viewMode: "table", databaseName: "N" });
    });

    it("refuse databaseId absent, invalide, viewMode inconnu ou gallery", () => {
      expect(err(doc(block())).path).toBe("content.0.attrs.databaseId");
      expect(err(doc(block({ databaseId: "abc" }))).path).toBe("content.0.attrs.databaseId");
      expect(err(doc(block({ databaseId: DB, viewMode: "gallery" }))).path).toBe("content.0.attrs.viewMode");
      expect(err(doc(block({ databaseId: DB, viewMode: "zzz" }))).path).toBe("content.0.attrs.viewMode");
    });
  });

  it("rejette une mark inconnue", () => {
    const e = err(
      doc({
        type: "paragraph",
        content: [{ type: "text", text: "a", marks: [{ type: "sparkle" }] }],
      }),
    );
    expect(e.path).toBe("content.0.content.0.marks.0.type");
  });

  it("rejette une racine non doc", () => {
    expect(err({ type: "paragraph" }).path).toBe("type");
  });

  it("rejette null, chaîne, tableau", () => {
    for (const v of [null, "x", [], 3]) err(v);
  });

  it("rejette plus de 512 Ko", () => {
    expect(MAX_CONTENT_JSON_BYTES).toBe(524288);
    const e = err(doc(p("a".repeat(MAX_CONTENT_JSON_BYTES))));
    expect(e.message).toContain("volumineux");
  });

  it("rejette une profondeur de 21", () => {
    expect(MAX_CONTENT_JSON_DEPTH).toBe(20);
    let node: Record<string, unknown> = p("x");
    for (let i = 0; i < 20; i++) node = { type: "blockquote", content: [node] };
    err(doc(node));
  });

  it("rejette un contenu invalide pour le schéma (listItem hors liste)", () => {
    err(doc({ type: "listItem", content: [p("a")] }));
  });

  it("refuse les liens javascript: dans la mark link", () => {
    const e = err(
      doc({
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "a",
            marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
          },
        ],
      }),
    );
    expect(e.path).toContain("marks.0.attrs.href");
  });

  it("accepte un lien https", () => {
    validateContentJson(
      doc({
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "a",
            marks: [{ type: "link", attrs: { href: "https://example.com" } }],
          },
        ],
      }),
    );
  });

  it("refuse une image dont src est une URL relative au protocole", () => {
    const e = err(doc({ type: "image", attrs: { src: "//evil.example/a.png" } }));
    expect(e.path).toBe("content.0.attrs.src");
    err(doc({ type: "image", attrs: { src: "/\\evil.example/a.png" } }));
  });

  it("refuse une image dont src n'est pas http(s) ou un chemin média interne", () => {
    const e = err(doc({ type: "image", attrs: { src: "data:image/png;base64,AAAA" } }));
    expect(e.path).toBe("content.0.attrs.src");
    err(doc({ type: "image", attrs: { src: "javascript:alert(1)" } }));
    validateContentJson(doc({ type: "image", attrs: { src: "https://x.fr/a.png" } }));
    validateContentJson(doc({ type: "image", attrs: { src: "/api/media/abc" } }));
  });
});

describe("validateContentJson, attrs stricts", () => {
  const task = (attrs: Record<string, unknown>) =>
    doc({ type: "taskList", content: [{ type: "taskItem", attrs, content: [p("t")] }] });
  const ap = "content.0.content.0.attrs";

  it("taskItem : nodeId non UUID refusé, UUID accepté", () => {
    expect(err(task({ nodeId: "abc" })).path).toBe(`${ap}.nodeId`);
    const ok = "123e4567-e89b-42d3-a456-426614174000";
    expect(() => validateContentJson(task({ nodeId: ok }))).not.toThrow();
    expect(() => validateContentJson(task({}))).not.toThrow();
  });

  it("taskItem : status hors énumération refusé", () => {
    expect(err(task({ status: "blocked" })).path).toBe(`${ap}.status`);
    expect(() => validateContentJson(task({ status: "in_progress" }))).not.toThrow();
  });

  it("taskItem : assigneeId et assigneeName forcés à null", () => {
    const out = validateContentJson(task({ assigneeId: "u1", assigneeName: "X" })) as any;
    const a = out.content[0].content[0].attrs;
    expect(a.assigneeId).toBeNull();
    expect(a.assigneeName).toBeNull();
  });

  const chart = (attrs: Record<string, unknown>) => doc({ type: "chartBlock", attrs });
  it("chartBlock : dataSource URL refusée, manuel accepté", () => {
    expect(err(chart({ dataSource: '{"type":"url","url":"http://x"}' })).path).toBe(
      "content.0.attrs.dataSource",
    );
    expect(() => validateContentJson(chart({ dataSource: '{"type":"manual"}' }))).not.toThrow();
    expect(() => validateContentJson(chart({}))).not.toThrow();
  });

  it("chartBlock : data/columns/colors JSON tableau borné", () => {
    expect(err(chart({ data: "pas json" })).path).toBe("content.0.attrs.data");
    expect(err(chart({ data: "{}" })).path).toBe("content.0.attrs.data");
    expect(err(chart({ data: JSON.stringify(Array(501).fill({})) })).path).toBe(
      "content.0.attrs.data",
    );
    expect(err(chart({ columns: JSON.stringify(Array(51).fill("a")) })).path).toBe(
      "content.0.attrs.columns",
    );
    expect(err(chart({ colors: "1" })).path).toBe("content.0.attrs.colors");
  });

  const tbl = (cell: Record<string, unknown>, rows = 1, cells = 1) =>
    doc({
      type: "table",
      content: Array.from({ length: rows }, () => ({
        type: "tableRow",
        content: Array.from({ length: cells }, () => ({
          type: "tableCell",
          attrs: cell,
          content: [p("a")],
        })),
      })),
    });
  it("tableaux : colspan, rowspan, colwidth, plafonds", () => {
    expect(err(tbl({ colspan: 21 })).path).toContain("colspan");
    expect(err(tbl({ rowspan: 0 })).path).toContain("rowspan");
    expect(err(tbl({ colwidth: [0] })).path).toContain("colwidth");
    expect(err(tbl({ colwidth: 5 })).path).toContain("colwidth");
    expect(() => validateContentJson(tbl({ colspan: 2, colwidth: [100, 200] }))).not.toThrow();
    expect(err(tbl({}, 201, 1)).message).toContain("lignes");
    expect(err(tbl({}, 1, 51)).message).toContain("cellules");
  });

  it("heading, orderedList, chaînes", () => {
    expect(err(doc({ type: "heading", attrs: { level: 7 } })).path).toBe("content.0.attrs.level");
    expect(err(doc({ type: "heading", attrs: { level: "2" } })).path).toBe("content.0.attrs.level");
    expect(
      err(doc({ type: "orderedList", attrs: { start: 100001 }, content: [] })).path,
    ).toBe("content.0.attrs.start");
    expect(
      err(doc({ type: "codeBlock", attrs: { language: "a".repeat(2001) } })).path,
    ).toBe("content.0.attrs.language");
  });

  it("liens et images : caractères de contrôle et hôte", () => {
    const img = (src: string) => doc({ type: "image", attrs: { src } });
    expect(err(img("/a b")).path).toBe("content.0.attrs.src");
    expect(err(img("/a\nb")).path).toBe("content.0.attrs.src");
    expect(err(img("/\t/evil.com")).path).toBe("content.0.attrs.src");
    const link = (href: string, extra: Record<string, unknown> = {}) =>
      doc({
        type: "paragraph",
        content: [{ type: "text", text: "a", marks: [{ type: "link", attrs: { href, ...extra } }] }],
      });
    expect(err(link("https://x.fr/a b")).path).toContain("href");
    expect(err(link("/\u0000x")).path).toContain("href");
    const out = validateContentJson(
      link("https://x.fr", { target: "_top", rel: "opener", class: "evil" }),
    ) as any;
    const m = out.content[0].content[0].marks[0].attrs;
    expect(m.target).toBe("_blank");
    expect(m.rel).toBe("noopener noreferrer nofollow");
    expect(m.class).toBeNull();
  });
});

describe("imbrication extrême", () => {
  it("100000 niveaux : ContentJsonError, sans RangeError", () => {
    let node: Record<string, unknown> = { type: "paragraph" };
    for (let i = 0; i < 100000; i++) node = { type: "blockquote", content: [node] };
    const e = err({ type: "doc", content: [node] });
    expect(e.message).toMatch(/Profondeur/);
  });
});
