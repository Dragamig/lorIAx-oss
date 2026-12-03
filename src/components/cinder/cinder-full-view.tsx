"use client";

import { useEffect, useRef, useState } from "react";
import { Clock, PanelRightOpen, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { PendingProposalsBanner } from "@/components/ai/pending-proposals-banner";
import { useIsMobile } from "@/hooks/use-mobile";
import { Hint } from "@/components/ui/hint";
import { CinderOwl } from "./cinder-owl";
import { CinderThread } from "./cinder-thread";
import { CinderComposer } from "./cinder-composer";
import { CinderHistory } from "./cinder-history";
import { useCinder } from "./cinder-provider";
import { useCinderEnabled } from "./use-cinder-enabled";
import { isToolPart, proposalIdOf } from "./tool-part-guards";

const iconBtn =
  "inline-flex size-7 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Vue plein écran de Cinder (page /ai), même fil et même saisie que le panneau. */
export function CinderFullView() {
  const t = useTranslations("cinder");
  const enabled = useCinderEnabled();
  const { messages, newConversation, collapse } = useCinder();
  const isMobile = useIsMobile();
  const [showHistory, setShowHistory] = useState(false);
  const refocusRef = useRef(false);
  const ref = useRef<HTMLDivElement>(null);

  // Curseur dans la saisie à l'ouverture. Le lien du menu cliqué garde le focus :
  // on le reprend, sauf si une autre saisie est déjà active.
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    const editing =
      !!active &&
      (active.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName));
    if (!editing) ref.current?.querySelector("textarea")?.focus();
  }, []);

  useEffect(() => {
    if (showHistory || !refocusRef.current) return;
    refocusRef.current = false;
    ref.current?.querySelector("textarea")?.focus();
  }, [showHistory]);

  if (!isMobile && showHistory) setShowHistory(false);

  function backToThread() {
    refocusRef.current = isMobile;
    setShowHistory(false);
  }

  function onNewConversation() {
    newConversation();
    if (showHistory) backToThread();
  }

  const historyLabel = showHistory ? t("historyBack") : t("historyShow");
  const historyOnly = isMobile && showHistory;

  const renderedProposalIds = messages.flatMap((m) =>
    (m.parts ?? []).filter(isToolPart).map(proposalIdOf).filter((id): id is string => id !== null),
  );

  return (
    <div ref={ref} className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-border bg-card px-6 py-3">
        <CinderOwl size="s" variant="head" />
        <h1 className="flex-1 truncate text-lg font-semibold">{t("name")}</h1>
        <Hint label={t("newConversation")}>
          <button type="button" aria-label={t("newConversation")} onClick={onNewConversation} className={iconBtn}>
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </Hint>
        {isMobile && (
          <Hint label={historyLabel}>
            <button
              type="button"
              aria-label={historyLabel}
              aria-pressed={showHistory}
              onClick={() => (showHistory ? backToThread() : setShowHistory(true))}
              className={`${iconBtn} ${showHistory ? "bg-muted" : ""}`}
            >
              <Clock className="size-4" aria-hidden="true" />
            </button>
          </Hint>
        )}
        {/* Sans panneau (assistant désactivé), « Rendre au panneau » n'aurait aucun effet. */}
        {enabled && (
          <Hint label={t("pageBack")} align="end">
            <button type="button" aria-label={t("pageBack")} onClick={collapse} className={iconBtn}>
              <PanelRightOpen className="size-4" aria-hidden="true" />
            </button>
          </Hint>
        )}
      </header>

      <PendingProposalsBanner hiddenIds={renderedProposalIds} />

      <div className="flex min-h-0 flex-1">
        {(!isMobile || historyOnly) && (
          <aside
            aria-label={t("historyAside")}
            className={historyOnly ? "min-h-0 w-full" : "min-h-0 w-[300px] shrink-0 border-r border-border"}
          >
            <CinderHistory context="full" onOpened={backToThread} />
          </aside>
        )}
        {!historyOnly && (
          <div className="mx-auto flex min-h-0 w-full max-w-[48rem] flex-1 flex-col">
            <CinderThread className="min-h-0 flex-1" />
            <CinderComposer />
          </div>
        )}
      </div>
    </div>
  );
}
