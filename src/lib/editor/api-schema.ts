import { Schema, type MarkSpec, type NodeSpec } from "@tiptap/pm/model";

/**
 * Schéma ProseMirror serveur de l'API v1 (blocs riches autorisés).
 * Les extensions de l'éditeur importent React et des node views : on redéclare
 * ici à la main les nœuds retenus, avec les mêmes noms, attrs, content et group.
 */

const DEFAULT_CHART_COLORS = JSON.stringify([
  "var(--loriax-chart-1, #6366f1)",
  "var(--loriax-chart-2, #f59e0b)",
  "var(--loriax-chart-3, #10b981)",
  "var(--loriax-chart-4, #ef4444)",
  "var(--loriax-chart-5, #8b5cf6)",
  "var(--loriax-chart-6, #06b6d4)",
  "var(--loriax-chart-7, #f97316)",
  "var(--loriax-chart-8, #ec4899)",
]);

const nodes: Record<string, NodeSpec> = {
  doc: { content: "block+" },
  text: { group: "inline" },
  paragraph: { group: "block", content: "inline*" },
  heading: {
    group: "block",
    content: "inline*",
    attrs: { level: { default: 1 } },
    defining: true,
  },
  bulletList: { group: "block", content: "listItem+" },
  orderedList: {
    group: "block",
    content: "listItem+",
    attrs: { start: { default: 1 }, type: { default: null } },
  },
  listItem: { content: "paragraph block*", defining: true },
  taskList: { group: "block", content: "taskItem+" },
  taskItem: {
    content: "paragraph block*",
    defining: true,
    attrs: {
      checked: { default: false },
      nodeId: { default: null },
      assigneeId: { default: null },
      assigneeName: { default: null },
      status: { default: "open" },
    },
  },
  blockquote: {
    group: "block",
    content: "block+",
    defining: true,
    attrs: { author: { default: null } },
  },
  codeBlock: {
    group: "block",
    content: "text*",
    marks: "",
    code: true,
    defining: true,
    attrs: { language: { default: null } },
  },
  horizontalRule: { group: "block" },
  hardBreak: { group: "inline", inline: true, selectable: false },
  calloutBlock: {
    group: "block",
    content: "block+",
    defining: true,
    attrs: { calloutType: { default: "info" }, emoji: { default: "ℹ️" } },
  },
  details: {
    group: "block",
    content: "detailsSummary detailsContent",
    defining: true,
    attrs: { open: { default: true } },
  },
  detailsSummary: { content: "inline*", defining: true },
  detailsContent: { group: "block", content: "block+" },
  table: {
    group: "block",
    content: "tableRow+",
    tableRole: "table",
    isolating: true,
    attrs: { tablePreset: { default: "default" } },
  },
  tableRow: { content: "(tableCell | tableHeader)*", tableRole: "row" },
  tableCell: {
    content: "block+",
    tableRole: "cell",
    isolating: true,
    attrs: {
      colspan: { default: 1 },
      rowspan: { default: 1 },
      colwidth: { default: null },
    },
  },
  tableHeader: {
    content: "block+",
    tableRole: "header_cell",
    isolating: true,
    attrs: {
      colspan: { default: 1 },
      rowspan: { default: 1 },
      colwidth: { default: null },
    },
  },
  image: {
    group: "block",
    attrs: { src: { default: null }, alt: { default: null }, title: { default: null } },
    draggable: true,
  },
  databaseBlock: {
    group: "block",
    atom: true,
    draggable: true,
    attrs: {
      databaseId: { default: null },
      databaseName: { default: "Nouvelle base" },
      viewMode: { default: "table" },
    },
  },
  chartBlock: {
    group: "block",
    atom: true,
    draggable: true,
    attrs: {
      chartType: { default: "bar" },
      title: { default: "" },
      data: { default: "[]" },
      columns: { default: "[]" },
      labelKey: { default: "label" },
      colors: { default: DEFAULT_CHART_COLORS },
      dataSource: { default: '{"type":"manual"}' },
    },
  },
};

const marks: Record<string, MarkSpec> = {
  bold: {},
  italic: {},
  strike: {},
  code: { excludes: "_" },
  underline: {},
  link: {
    attrs: {
      href: { default: null },
      target: { default: "_blank" },
      rel: { default: "noopener noreferrer nofollow" },
      class: { default: null },
    },
    inclusive: false,
  },
};

export const apiEditorSchema = new Schema({ nodes, marks });

export const API_ALLOWED_NODES: readonly string[] = Object.keys(nodes);

/** Blocs à données externes ou à effets de bord, refusés par l'API. */
export const API_REJECTED_BLOCKS: readonly string[] = [
  "designBlock",
  "spreadsheetBlock",
  "whiteboardBlock",
  "mindmapBlock",
  "mapBlock",
  "calendarBlock",
  "chronoBlock",
  "presentationBlock",
  "videoEditorBlock",
  "meetingBlock",
  "syncedBlock",
  "automationButton",
  "buttonBlock",
  "fileBlock",
];
