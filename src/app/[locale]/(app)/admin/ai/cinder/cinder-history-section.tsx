"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, History, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import {
  HISTORY_RETENTION_MAX,
  HISTORY_RETENTION_MIN,
  isValidRetentionInput,
} from "@/lib/ai/cinder/history/retention-settings-shared";

export type CinderHistorySectionProps =
  | { status: "ready"; days: string; onChange: (days: string) => void }
  | { status: "loading" }
  | { status: "error"; message: string; onRetry: () => void; retrying?: boolean };

export function CinderHistorySection(props: CinderHistorySectionProps) {
  const t = useTranslations("admin.ai.cinderHistory");
  const id = useId();
  const rangeId = `${id}-range`;
  const errorId = `${id}-error`;

  if (props.status === "loading") {
    return (
      <section
        aria-labelledby={`${id}-title`}
        aria-busy="true"
        className="rounded-lg border bg-card p-6 space-y-3"
        data-testid="cinder-history-loading"
      >
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-primary" aria-hidden="true" />
          <h3 id={`${id}-title`} className="text-lg font-semibold">
            {t("title")}
          </h3>
        </div>
        <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {t("loading")}
        </p>
        <div className="h-9 w-28 animate-pulse rounded-md bg-muted" aria-hidden="true" />
      </section>
    );
  }

  if (props.status === "error") {
    return (
      <section aria-labelledby={`${id}-title`} className="space-y-3" data-testid="cinder-history-error">
        <h3 id={`${id}-title`} className="text-sm font-medium">
          {t("title")}
        </h3>
        <div role="alert" className="flex items-start gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-4">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{props.message}</p>
            <Hint label={props.retrying ? t("retryBusyHint") : t("retryHint")} disabled={props.retrying}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={props.onRetry}
                disabled={props.retrying}
                aria-busy={props.retrying ? true : undefined}
                aria-label={t("retry")}
              >
                <RefreshCw className={`mr-2 h-3.5 w-3.5${props.retrying ? " animate-spin" : ""}`} aria-hidden="true" />
                {t("retry")}
              </Button>
            </Hint>
          </div>
        </div>
      </section>
    );
  }

  const invalid = !isValidRetentionInput(props.days);
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border bg-card p-6 space-y-4"
      data-testid="cinder-history-section"
    >
      <div className="flex items-center gap-2">
        <History className="h-5 w-5 text-primary" aria-hidden="true" />
        <h3 id={`${id}-title`} className="text-lg font-semibold">
          {t("title")}
        </h3>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${id}-days`} className="text-sm font-medium">
          {t("label")}
        </label>
        <div className="flex items-center gap-2">
          <input
            id={`${id}-days`}
            type="number"
            inputMode="numeric"
            min={HISTORY_RETENTION_MIN}
            max={HISTORY_RETENTION_MAX}
            step={1}
            value={props.days}
            onChange={(e) => props.onChange(e.target.value)}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${rangeId} ${errorId}` : rangeId}
            className="h-9 w-28 rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-[invalid=true]:border-red-600"
          />
          <span className="text-sm text-muted-foreground">{t("unit")}</span>
        </div>
        <p id={rangeId} className="text-xs text-muted-foreground">
          {t("range")}
        </p>
        {invalid ? (
          <p id={errorId} role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
            {t("invalid")}
          </p>
        ) : null}
      </div>
    </section>
  );
}
