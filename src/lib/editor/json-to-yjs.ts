import * as Y from "yjs";
import { prosemirrorJSONToYDoc } from "y-prosemirror";
import { apiEditorSchema } from "./api-schema";

/** Nom du fragment Yjs de l'éditeur (identique à markdown-sync.ts). */
export const YJS_FRAGMENT = "default";

/**
 * L'éditeur affiche l'état d'une tâche via `status` (défaut "open") : sans lui,
 * `checked: true` serait ignoré. On dérive `status` de `checked` quand il est absent.
 */
function withTaskStatus(node: Record<string, unknown>): Record<string, unknown> {
  const children = node.content as Array<Record<string, unknown>> | undefined;
  const out: Record<string, unknown> = children ? { ...node, content: children.map(withTaskStatus) } : { ...node };
  if (node.type === "taskItem") {
    const attrs = { ...((node.attrs as Record<string, unknown> | undefined) ?? {}) };
    if (attrs.status === undefined) attrs.status = attrs.checked === true ? "done" : "open";
    out.attrs = attrs;
  }
  return out;
}

/** JSON Tiptap validé vers état Yjs binaire (mise à jour complète). */
export function contentJsonToYjsState(json: Record<string, unknown>): Uint8Array {
  const ydoc = prosemirrorJSONToYDoc(apiEditorSchema, withTaskStatus(json), YJS_FRAGMENT);
  return Y.encodeStateAsUpdate(ydoc);
}

const BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "listItem",
  "taskItem",
  "blockquote",
  "codeBlock",
  "detailsSummary",
  "tableRow",
  "tableCell",
  "tableHeader",
]);

/** Texte brut d'un JSON Tiptap : nœuds texte, blocs séparés par un saut de ligne. */
export function contentJsonToPlainText(json: Record<string, unknown>): string {
  const lines: string[] = [];
  let current = "";
  const flush = () => {
    const t = current.trim();
    if (t) lines.push(t);
    current = "";
  };
  const visit = (node: Record<string, unknown>) => {
    if (node.type === "text") {
      current += String(node.text ?? "");
      return;
    }
    if (node.type === "hardBreak") {
      current += " ";
      return;
    }
    const children = (node.content as Array<Record<string, unknown>> | undefined) ?? [];
    const isBlock = BLOCK_TYPES.has(String(node.type));
    if (isBlock) flush();
    for (const c of children) visit(c);
    if (isBlock) flush();
  };
  visit(json);
  flush();
  return lines.join("\n");
}
