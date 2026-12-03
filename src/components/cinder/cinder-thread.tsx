"use client";

import { Fragment, useEffect, useMemo, useRef } from "react";
import type { UIMessage } from "ai";
import { AlertCircle, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { MarkdownContent } from "@/components/ai/markdown-content";
import { Hint } from "@/components/ui/hint";
import { getClientSlots } from "@/lib/modules/hooks.client";
import { CinderOwl } from "./cinder-owl";
import { useCinder } from "./cinder-provider";
import { ToolPartView } from "./tool-part-view";
import { errorKeyOf } from "./cinder-error";
import { isToolPart } from "./tool-part-guards";
import { fitHistoryToBudget } from "@/lib/ai/cinder/history/context-window";

function textOf(message: UIMessage): string {
  return (message.parts ?? [])
    .map((p) => (p.type === "text" ? p.text.trim() : ""))
    .filter(Boolean)
    .join("\n\n");
}

const ACTION =
  "inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function statusOf(message: UIMessage): string | undefined {
  const meta = message.metadata as { status?: unknown } | undefined;
  return typeof meta?.status === "string" ? meta.status : undefined;
}

function TypingDots({ label }: { label: string }) {
  return (
    <div className="flex gap-2">
      <CinderOwl size="s" variant="head" className="mt-2 shrink-0" />
      <div role="status" aria-label={label} className="rounded-xl bg-muted px-3 py-2.5">
        <div className="flex h-4 items-center gap-1">
          {[0, 1, 2].map((i) => (
            <span key={i} className="typing-dot size-1.5 rounded-full bg-muted-foreground" style={{ animationDelay: `${i * 0.15}s` }} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function CinderThread({ className }: { className?: string }) {
  const t = useTranslations("cinder");
  const { messages, status, error, isBusy, interruptedId, send, regenerate, historyStatus, requestedConversationId, openConversation } = useCinder();
  const { helpBugReport } = getClientSlots();
  const logRef = useRef<HTMLDivElement>(null);
  const lastId = messages[messages.length - 1]?.id;
  // Recalculé seulement quand le nombre de messages ou le dernier identifiant change, pas à chaque fragment streamé.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cutoffIndex = useMemo(() => fitHistoryToBudget(messages).firstKeptIndex, [messages.length, lastId]);

  useEffect(() => {
    // Défilement du conteneur lui-même : une sentinelle vide en fin de fil ajouterait un écart (gap) sous le dernier message.
    const log = logRef.current;
    log?.scrollTo?.({ top: log.scrollHeight, behavior: "smooth" });
  }, [messages, status, error]);

  const last = messages[messages.length - 1];
  const lastHasContent = !!last && last.role === "assistant" && (textOf(last) !== "" || (last.parts ?? []).some(isToolPart));
  const live = isBusy
    ? t("liveStatus.writing")
    : status === "ready" && last?.role === "assistant"
      ? t("liveStatus.done")
      : "";
  const showTyping = status === "submitted" || (status === "streaming" && !lastHasContent);

  const suggestions = ["share", "createBase", "summarize", ...(helpBugReport ? ["bug"] : [])];

  return (
    <div ref={logRef} role="log" aria-live="off" aria-label={t("fullLabel")} className={`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 ${className ?? ""}`}>
      <div aria-live="polite" className="sr-only">
        {live}
      </div>

      {historyStatus === "loading" && (
        <div role="status" aria-busy="true" aria-label={t("conversationLoading")} className="flex flex-1 flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} data-skeleton className={`h-12 animate-pulse rounded-xl bg-muted motion-reduce:animate-none ${i % 2 === 0 ? "w-3/4" : "ml-auto w-2/3"}`} />
          ))}
        </div>
      )}

      {historyStatus === "error" && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span className="flex-1">{t("conversationLoadError")}</span>
          {requestedConversationId !== null && (
            <Hint label={t("retry")}>
              <button type="button" aria-label={t("retry")} onClick={() => void openConversation(requestedConversationId)} className={ACTION}>
                <RotateCcw className="size-3" aria-hidden="true" />
                {t("retry")}
              </button>
            </Hint>
          )}
        </div>
      )}

      {messages.length === 0 && historyStatus !== "loading" && historyStatus !== "error" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <CinderOwl size="l" />
          <h2 className="text-base font-semibold">{t("emptyTitle")}</h2>
          <div className="flex flex-wrap justify-center gap-2">
            {suggestions.map((s) => (
              <Hint key={s} label={t("suggestionHint")}>
                <button
                  type="button"
                  onClick={() => send(t(`suggestions.${s}`))}
                  className="min-h-7 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary/40 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {t(`suggestions.${s}`)}
                </button>
              </Hint>
            ))}
          </div>
        </div>
      )}

      {messages.map((message, index) => {
        const text = textOf(message);
        const toolParts = (message.parts ?? []).filter(isToolPart);
        const isUser = message.role === "user";
        const recorded = statusOf(message);
        const isLast = index === messages.length - 1;
        const interrupted = recorded === "interrupted" || interruptedId === message.id;
        const failed = recorded === "error";
        const separator =
          index === cutoffIndex && index > 0 ? (
            <div key={`${message.id}-cutoff`} role="separator" className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" aria-hidden="true" />
              <span>{t("contextCutoff")}</span>
              <span className="h-px flex-1 bg-border" aria-hidden="true" />
            </div>
          ) : null;
        if (!text && toolParts.length === 0 && !interrupted && !failed) return separator;
        return (
          <Fragment key={message.id}>
          {separator}
          <div data-message-id={message.id} className="flex flex-col gap-1">
            {(text || toolParts.length > 0) && (
            <div className={`flex gap-2 ${isUser ? "justify-end" : ""}`}>
              {!isUser && <CinderOwl size="s" variant="head" className="mt-2 shrink-0" />}
              <div className={`flex min-w-0 flex-col gap-2 ${isUser ? "max-w-[85%] items-end" : "max-w-full flex-1"}`}>
                {text && (
                  <div className={`rounded-xl px-3 py-2 text-sm ${isUser ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                    {isUser ? <div className="whitespace-pre-wrap break-words">{text}</div> : <MarkdownContent text={text} />}
                  </div>
                )}
                {toolParts.map((part, i) => (
                  <ToolPartView key={`${message.id}-${i}`} part={part} />
                ))}
              </div>
            </div>
            )}
            {interrupted && (
              <div className="ml-6 flex items-center gap-2 text-xs text-muted-foreground">
                <span>{t("interrupted")}</span>
                {isLast && (
                  <Hint label={t("regenerate")}>
                    <button type="button" aria-label={t("regenerate")} onClick={() => regenerate()} className={ACTION}>
                      <RotateCcw className="size-3" aria-hidden="true" />
                      {t("regenerate")}
                    </button>
                  </Hint>
                )}
              </div>
            )}
            {failed && (
              <div className="ml-6 flex items-center gap-2 text-xs text-muted-foreground">
                <AlertCircle className="size-3 shrink-0" aria-hidden="true" />
                <span>{t("errors.generic")}</span>
                {isLast && (
                  <Hint label={t("retry")}>
                    <button type="button" aria-label={t("retry")} onClick={() => regenerate()} className={ACTION}>
                      <RotateCcw className="size-3" aria-hidden="true" />
                      {t("retry")}
                    </button>
                  </Hint>
                )}
              </div>
            )}
          </div>
          </Fragment>
        );
      })}

      {showTyping && <TypingDots label={t("thinking")} />}

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span className="flex-1">{t(errorKeyOf(error))}</span>
          <Hint label={t("retry")}>
            <button type="button" aria-label={t("retry")} onClick={() => regenerate()} className={ACTION}>
              <RotateCcw className="size-3" aria-hidden="true" />
              {t("retry")}
            </button>
          </Hint>
        </div>
      )}
    </div>
  );
}
