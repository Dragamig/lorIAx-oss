import type { ToolPart } from "@/components/ai/tool-call-line";

export function isToolPart(p: { type: string }): p is ToolPart {
  return p.type.startsWith("tool-");
}

/** Identifiant de proposition d'une partie outil `propose_*` terminée (règle R4), sinon null. */
export function proposalIdOf(part: ToolPart): string | null {
  if (part.state !== "output-available") return null;
  const out = part.output as { proposalId?: unknown } | null | undefined;
  return typeof out?.proposalId === "string" ? out.proposalId : null;
}
