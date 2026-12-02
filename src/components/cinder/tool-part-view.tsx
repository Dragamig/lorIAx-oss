"use client";

import { CreationCard } from "@/components/ai/creation-card";
import { ProposalCard } from "@/components/ai/proposal-card";
import { Wrench } from "lucide-react";
import { useTranslations } from "next-intl";
import { KNOWN_TOOL_NAMES, ToolCallLine, toolNameOf, type ToolPart } from "@/components/ai/tool-call-line";
import { getClientSlots } from "@/lib/modules/hooks.client";
import { BugDraftCard } from "./bug-draft-card";
import { BugReportCard } from "./bug-report-card";
import { proposalIdOf } from "./tool-part-guards";

function bugOf(part: ToolPart): { number: number; url: string } | null {
  if (part.type !== "tool-report_bug" || part.state !== "output-available") return null;
  const out = part.output as { ok?: unknown; number?: unknown; url?: unknown } | null | undefined;
  if (out?.ok !== true || typeof out.number !== "number" || typeof out.url !== "string") return null;
  return { number: out.number, url: out.url };
}

function bugDraftOf(part: ToolPart): { title: string; description: string } | null {
  if (part.type !== "tool-report_bug" || part.state !== "output-available") return null;
  const out = part.output as { status?: unknown; title?: unknown; description?: unknown } | null | undefined;
  if (out?.status !== "draft" || typeof out.title !== "string" || typeof out.description !== "string") return null;
  return { title: out.title, description: out.description };
}

function isAvailable(part: ToolPart): boolean {
  const name = toolNameOf(part);
  if (!KNOWN_TOOL_NAMES.includes(name)) return false;
  return name !== "report_bug" || !!getClientSlots().helpBugReport;
}

function UnavailableLine() {
  const t = useTranslations("cinder");
  return (
    <div data-state="neutral" className="flex min-h-7 items-center gap-2 rounded-md border border-border bg-card px-2 py-1 text-sm text-muted-foreground">
      <Wrench className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{t("toolUnavailable")}</span>
    </div>
  );
}

export function ToolPartView({ part }: { part: ToolPart }) {
  const proposalId = proposalIdOf(part);
  if (proposalId) {
    return part.type.startsWith("tool-propose_create_") ? (
      <CreationCard proposalId={proposalId} />
    ) : (
      <ProposalCard proposalId={proposalId} />
    );
  }
  if (!isAvailable(part)) return <UnavailableLine />;
  const draft = bugDraftOf(part);
  if (draft) return <BugDraftCard title={draft.title} description={draft.description} />;
  const bug = bugOf(part);
  if (bug) return <BugReportCard number={bug.number} url={bug.url} />;
  return <ToolCallLine part={part} />;
}
