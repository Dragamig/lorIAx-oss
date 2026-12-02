"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Info, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname } from "@/i18n/routing";
import { Hint } from "@/components/ui/hint";
import { useCinder } from "./cinder-provider";

const MAX_ROWS = 6;

export function CinderComposer({ className }: { className?: string }) {
  const t = useTranslations("cinder");
  const { draft, setDraft, send, stop, isBusy, historyStatus } = useCinder();
  const pathname = usePathname();
  const [composing, setComposing] = useState(false);
  const lockRef = useRef(false);
  const compositionEndRef = useRef(0);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const empty = draft.trim().length === 0;
  const loadingConversation = historyStatus === "loading";
  const sendBlocked = empty || loadingConversation;
  const rows = Math.min(MAX_ROWS, Math.max(1, draft.split("\n").length));

  useEffect(() => {
    if (draft !== "") lockRef.current = false;
  }, [draft]);

  function submit() {
    if (sendBlocked || isBusy || lockRef.current) return;
    lockRef.current = true;
    // Le brouillon n'est vidé que si le message est réellement parti.
    if (send(draft)) setDraft("");
    else lockRef.current = false;
  }

  const btn =
    "inline-flex size-7 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

  return (
    <div className={`border-t border-border bg-card p-3 ${className ?? ""}`}>
      <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Info className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{t("composer.context", { page: pathname })}</span>
      </div>
      <div className="flex items-end gap-2 rounded-lg border border-input bg-background p-2 focus-within:ring-2 focus-within:ring-ring">
        <textarea
          ref={taRef}
          data-cinder-input=""
          value={draft}
          rows={rows}
          aria-label={t("composer.label")}
          placeholder={t("composer.placeholder")}
          onChange={(e) => setDraft(e.target.value)}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => {
            setComposing(false);
            compositionEndRef.current = Date.now();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey) return;
            // Safari emits the confirming Enter after compositionend with isComposing false.
            const ime = composing || e.nativeEvent.isComposing || e.keyCode === 229 || Date.now() - compositionEndRef.current < 100;
            if (ime) return;
            e.preventDefault();
            submit();
          }}
          className="max-h-40 min-w-0 flex-1 resize-none bg-transparent py-1 text-sm leading-5 outline-none placeholder:text-muted-foreground"
        />
        {isBusy ? (
          <Hint label={t("composer.stop")} side="top" align="end">
            <button
              type="button"
              aria-label={t("composer.stop")}
              onClick={stop}
              className={`${btn} border border-border bg-background hover:bg-muted`}
            >
              <Square className="size-3.5" aria-hidden="true" />
            </button>
          </Hint>
        ) : (
          <Hint
            label={loadingConversation ? t("conversationLoading") : empty ? t("composer.sendDisabledEmpty") : `${t("composer.send")} (${t("composer.sendHint")})`}
            side="top"
            align="end"
          >
            <button
              type="button"
              aria-label={t("composer.send")}
              aria-disabled={sendBlocked}
              onClick={submit}
              className={`${btn} bg-primary text-primary-foreground ${sendBlocked ? "opacity-50" : "hover:opacity-90"}`}
            >
              <ArrowUp className="size-4" aria-hidden="true" />
            </button>
          </Hint>
        )}
      </div>
    </div>
  );
}
