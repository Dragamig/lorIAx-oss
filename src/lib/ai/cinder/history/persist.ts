import type { UIMessage } from "ai";
import type { AiMessageStatus } from "@/lib/db/schema-conversations";
import { TOOL_OUTPUT_MAX_CHARS } from "./limits";

type Part = UIMessage["parts"][number];
type Outcome = { status: "completed" | "failed" | "aborted" | "unknown" };

const STATUS: Record<Outcome["status"], AiMessageStatus> = {
  completed: "complete",
  aborted: "interrupted",
  failed: "error",
  unknown: "error",
};

const NUL = /\u0000/g;

/** Postgres rejects U+0000 and lone surrogates in varchar and jsonb: clean every string. */
export function wellFormed(text: string): string {
  return text.replace(NUL, "").toWellFormed();
}

function stripNul<T>(value: T): T {
  if (typeof value === "string") return wellFormed(value) as unknown as T;
  if (Array.isArray(value)) return value.map(stripNul) as unknown as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [wellFormed(k), stripNul(v)])) as T;
  }
  return value;
}

function sanitizePart(raw: Part): Part {
  const part = stripNul(raw);
  const p = part as unknown as Record<string, unknown>;
  if (typeof p.type !== "string" || !(p.type.startsWith("tool-") || p.type === "dynamic-tool")) return part;
  if (p.state === "input-available" || p.state === "input-streaming") {
    const { output: _o, ...rest } = p;
    return { ...rest, state: "output-error", errorText: "not_executed" } as unknown as Part;
  }
  if (p.state === "output-available" && p.output !== undefined) {
    let size = 0;
    try {
      size = JSON.stringify(p.output)?.length ?? 0;
    } catch {
      size = Infinity;
    }
    if (size > TOOL_OUTPUT_MAX_CHARS) return { ...p, output: { truncated: true } } as unknown as Part;
  }
  return part;
}

export function toStoredAssistant(args: { responseMessage: UIMessage; outcome: Outcome }): {
  parts: UIMessage["parts"];
  status: AiMessageStatus;
} {
  const parts = (args.responseMessage?.parts ?? []).map(sanitizePart);
  return { parts, status: STATUS[args.outcome.status] ?? "error" };
}

export function extractProposalIds(parts: UIMessage["parts"]): string[] {
  const ids: string[] = [];
  for (const part of parts) {
    const p = part as unknown as { type?: string; state?: string; output?: { proposalId?: unknown } };
    if (typeof p.type !== "string" || !(p.type.startsWith("tool-") || p.type === "dynamic-tool")) continue;
    if (p.state !== "output-available") continue;
    const id = p.output?.proposalId;
    if (typeof id === "string" && id) ids.push(id);
  }
  return ids;
}
