/**
 * Fenêtre de contexte envoyée au modèle. Module pur (aucun import serveur ni base) : consommé aussi par le client.
 */
import type { UIMessage } from "ai";
import { HISTORY_MAX_TOKENS } from "./limits";

type Part = UIMessage["parts"][number];

const estimateTokens = (chars: number) => Math.ceil(chars / 4);

function messageChars(m: UIMessage): number {
  let n = 0;
  for (const p of m.parts) if (p.type === "text") n += p.text.length;
  return n;
}

function isToolPart(p: Part): boolean {
  return p.type.startsWith("tool-") || p.type === "dynamic-tool";
}

function toolName(p: Part): string {
  if (p.type === "dynamic-tool") return String((p as { toolName?: string }).toolName ?? "inconnu");
  return p.type.slice("tool-".length);
}

function outputLines(output: unknown): number | null {
  if (Array.isArray(output)) return output.length;
  if (output && typeof output === "object") {
    const o = output as Record<string, unknown>;
    for (const k of ["rows", "results", "items"]) if (Array.isArray(o[k])) return (o[k] as unknown[]).length;
  }
  return null;
}

function toolSummary(p: Part): string {
  const part = p as { state?: string; output?: unknown };
  const state =
    part.state === "output-available" ? "ok" : part.state === "output-error" ? "erreur" : "non exécuté";
  const n = outputLines(part.output);
  return `[outil ${toolName(p)} : ${state}${n === null ? "" : `, ${n} lignes`}]`;
}

function statusOf(m: UIMessage): string | undefined {
  const meta = m.metadata as { status?: unknown } | undefined;
  return typeof meta?.status === "string" ? meta.status : undefined;
}

/** Message réduit à des parties texte (résumés d'outils en texte, jamais de partie `tool-*`). */
function reduce(m: UIMessage): UIMessage {
  const textOnly = statusOf(m) === "interrupted" || statusOf(m) === "error";
  const parts: Part[] = [];
  for (const p of m.parts) {
    if (p.type === "text") {
      if (p.text.trim()) parts.push({ type: "text", text: p.text });
    } else if (p.type === "file") {
      const f = p as { filename?: string; mediaType?: string };
      parts.push({ type: "text", text: `[fichier : ${f.filename || f.mediaType || "joint"}]` });
    } else if (!textOnly && isToolPart(p)) {
      parts.push({ type: "text", text: toolSummary(p) });
    }
  }
  return { ...m, parts };
}

export function fitHistoryToBudget(
  messages: UIMessage[],
  maxTokens: number = HISTORY_MAX_TOKENS,
): { kept: UIMessage[]; firstKeptIndex: number } {
  const items: { msg: UIMessage; index: number }[] = [];
  messages.forEach((m, index) => {
    const msg = reduce(m);
    if (msg.parts.length > 0) items.push({ msg, index });
  });
  if (items.length === 0) return { kept: [], firstKeptIndex: 0 };

  let lastUser = -1;
  items.forEach((it, i) => {
    if (it.msg.role === "user") lastUser = i;
  });

  let start = 0;
  const sum = (from: number) => estimateTokens(items.slice(from).reduce((s, it) => s + messageChars(it.msg), 0));

  if (lastUser >= 0) {
    // Retrait des plus anciens par paires : un message utilisateur et les réponses qui le suivent.
    while (start < lastUser && sum(start) > maxTokens) {
      start++;
      while (start < lastUser && items[start].msg.role !== "user") start++;
    }
    // Le début gardé est un message utilisateur.
    while (start < lastUser && items[start].msg.role !== "user") start++;
  } else {
    while (start < items.length - 1 && sum(start) > maxTokens) start++;
  }

  // Reste au-dessus de la borne : troncature dans l'ordre (dernier message utilisateur d'abord, puis réponses suivantes).
  let left = maxTokens * 4;
  const kept: UIMessage[] = [];
  for (const it of items.slice(start)) {
    const parts: Part[] = [];
    for (const p of it.msg.parts) {
      if (p.type !== "text") continue;
      if (left <= 0) break;
      let text = p.text.slice(0, left);
      if (/[\uD800-\uDBFF]$/.test(text) && text.length < p.text.length) text = text.slice(0, -1);
      left -= text.length;
      if (text) parts.push({ type: "text", text });
    }
    if (parts.length > 0) kept.push({ ...it.msg, parts });
  }
  return { kept, firstKeptIndex: items[start].index };
}
