"use client";

import { Bug, ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { Hint } from "@/components/ui/hint";

function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Carte confirmant la creation d'une issue par l'outil report_bug. Seule une URL https est liee. */
export function BugReportCard({ number, url }: { number: number; url: string }) {
  const t = useTranslations("cinder");
  const linkable = isHttps(url);
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-3 text-sm">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
        <Bug className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{t("bug.sent")}</div>
        <div className="truncate text-xs text-muted-foreground">{t("bug.issue", { number: `#${number}` })}</div>
      </div>
      {linkable && (
        <Hint label={t("bug.openIssue")}>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("bug.openIssue")}
            className="inline-flex size-7 items-center justify-center rounded-md border border-border hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </Hint>
      )}
    </div>
  );
}
