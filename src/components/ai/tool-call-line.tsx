"use client";

import { useId, useState } from "react";
import {
  BookOpen,
  Bug,
  Check,
  ChevronRight,
  Database,
  FileText,
  Loader2,
  Merge,
  MinusCircle,
  Pencil,
  Presentation,
  Rows3,
  Search,
  Table2,
  Trash2,
  Wrench,
  type LucideIcon,
  Mail,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Hint } from "@/components/ui/hint";

/** Partie d'outil d'un message du SDK (type `tool-<nom>`). */
export type ToolPart = {
  type: string;
  state?: "input-streaming" | "input-available" | "output-available" | "output-error" | string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

const TOOLS: Record<string, LucideIcon> = {
  search_help: BookOpen,
  list_databases: Database,
  describe_database: Database,
  query_rows: Table2,
  find_duplicates: Search,
  list_my_mails: Mail,
  report_bug: Bug,
  propose_update_rows: Pencil,
  propose_delete_rows: Trash2,
  propose_merge_duplicates: Merge,
  propose_create_rows: Rows3,
  propose_create_document: FileText,
  propose_create_spreadsheet: Table2,
  propose_create_presentation: Presentation,
};

const OUTPUT_MAX_CHARS = 1500;

/** Noms d'outils connus de la ligne d'appel (test de couverture contre le registre du chat). */
export const KNOWN_TOOL_NAMES = Object.keys(TOOLS);

export function toolNameOf(part: ToolPart): string {
  return part.type.startsWith("tool-") ? part.type.slice("tool-".length) : part.type;
}

function condense(value: unknown): string {
  if (value === undefined) return "";
  let text: string;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  return text.length > OUTPUT_MAX_CHARS ? `${text.slice(0, OUTPUT_MAX_CHARS)}…` : text;
}

/** Ligne compacte et repliable d'un appel d'outil de lecture. Le détail ne s'affiche qu'au dépliage. */
export function ToolCallLine({ part }: { part: ToolPart }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const name = toolNameOf(part);
  const t = useTranslations("cinder.tools");
  const tc = useTranslations("cinder");
  const known = Object.hasOwn(TOOLS, name);
  const label = known ? t(name) : t("unknown");
  const Icon = known ? TOOLS[name] : Wrench;
  const failed = part.state === "output-error";
  const done = part.state === "output-available";
  const notExecuted = failed && part.errorText === "not_executed";
  const status = tc(notExecuted ? "toolStatus.notExecuted" : failed ? "toolStatus.failed" : done ? "toolStatus.done" : "toolStatus.running");
  const StatusIcon = failed ? MinusCircle : done ? Check : Loader2;
  const hint = tc(open ? "toolHideDetail" : "toolShowDetail");
  return (
    <div className="rounded-md border border-border bg-card text-sm" data-state={failed ? "neutral" : done ? "done" : "running"}>
      <Hint label={hint} className="flex w-full">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={`${label}, ${status}. ${hint}`}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-7 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <StatusIcon
            className={`size-4 shrink-0 ${failed ? "text-muted-foreground" : done ? "text-emerald-600 dark:text-emerald-400" : "animate-spin"}`}
            aria-hidden="true"
          />
          <span className="shrink-0 text-xs">{status}</span>
          <ChevronRight className={`size-4 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />
        </button>
      </Hint>
      {open ? (
        <div id={bodyId} className="space-y-1 border-t border-border px-3 py-2 text-xs text-muted-foreground">
          {part.input !== undefined ? <pre className="whitespace-pre-wrap break-words">{condense(part.input)}</pre> : null}
          {failed ? (
            <p>{notExecuted ? tc("toolStatus.notExecuted") : (part.errorText ?? tc("toolFailed"))}</p>
          ) : part.output !== undefined ? (
            <pre className="whitespace-pre-wrap break-words">{condense(part.output)}</pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
