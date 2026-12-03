"use client";

import { useEffect, useRef, useState } from "react";
import { Clock, Maximize2, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname } from "@/i18n/routing";
import { useIsMobile } from "@/hooks/use-mobile";
import { Hint } from "@/components/ui/hint";
import { CinderOwl } from "./cinder-owl";
import { CinderThread } from "./cinder-thread";
import { CinderComposer } from "./cinder-composer";
import { CinderHistory } from "./cinder-history";
import { useCinder } from "./cinder-provider";
import { useCinderEnabled } from "./use-cinder-enabled";
import { CINDER_BUTTON_ATTR } from "./cinder-button";

const iconBtn =
  "inline-flex size-7 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function CinderPanel() {
  const t = useTranslations("cinder");
  const enabled = useCinderEnabled();
  const { panelOpen, focusRequest, closePanel, expand, newConversation, conversationTitle } = useCinder();
  const [showHistory, setShowHistory] = useState(false);
  const refocusRef = useRef(false);
  const pathname = usePathname();
  const isMobile = useIsMobile();
  const ref = useRef<HTMLElement>(null);
  const visible = enabled && panelOpen && !(pathname === "/ai" || pathname.startsWith("/ai/"));

  const handledFocusRef = useRef(0);
  const openerRef = useRef<HTMLElement | null>(null);

  // Le focus ne bouge que sur une ouverture demandée, jamais quand le panneau réapparaît
  // (rechargement avec l'état mémorisé, retour depuis /ai par un lien du menu).
  useEffect(() => {
    if (!visible || focusRequest === handledFocusRef.current) return;
    handledFocusRef.current = focusRequest;
    const active = document.activeElement;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    ref.current?.querySelector("textarea")?.focus();
  }, [visible, focusRequest]);

  // Le panneau rouvre toujours sur la conversation courante, jamais sur la vue Historique.
  if (!visible && showHistory) setShowHistory(false);

  // Retour au fil (conversation ouverte ou nouvelle) : le curseur revient dans la saisie.
  useEffect(() => {
    if (showHistory || !refocusRef.current) return;
    refocusRef.current = false;
    ref.current?.querySelector("textarea")?.focus();
  }, [showHistory]);

  if (!visible) return null;

  function backToThread() {
    refocusRef.current = true;
    setShowHistory(false);
  }

  function onNewConversation() {
    newConversation();
    if (showHistory) backToThread();
  }

  const historyLabel = showHistory ? t("historyBack") : t("historyShow");

  function close() {
    closePanel();
    // Sur mobile le bouton chouette vit dans le tiroir du menu, fermé : retour à l'élément d'origine.
    const opener = openerRef.current;
    if (isMobile && opener?.isConnected) opener.focus();
    else document.querySelector<HTMLElement>(`[${CINDER_BUTTON_ATTR}]`)?.focus();
  }

  function trapTab(e: React.KeyboardEvent) {
    const nodes = ref.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    );
    if (!nodes || nodes.length === 0) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !ref.current?.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !ref.current?.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Tab" && isMobile) return trapTab(e);
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    e.stopPropagation();
    close();
  }

  const body = (
    <>
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <CinderOwl size="m" variant="head" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{t("name")}</h2>
          <p className="truncate text-xs text-muted-foreground">{conversationTitle ?? t("newConversation")}</p>
        </div>
        <Hint label={t("newConversation")}>
          <button type="button" aria-label={t("newConversation")} onClick={onNewConversation} className={iconBtn}>
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </Hint>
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
        <Hint label={t("expand")}>
          <button type="button" aria-label={t("expand")} onClick={expand} className={iconBtn}>
            <Maximize2 className="size-4" aria-hidden="true" />
          </button>
        </Hint>
        <Hint label={`${t("close")} (${t("escapeKey")})`} align="end">
          <button type="button" aria-label={t("close")} onClick={close} className={iconBtn}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </Hint>
      </header>
      {showHistory ? (
        <div className="min-h-0 flex-1">
          <CinderHistory context="panel" onOpened={backToThread} />
        </div>
      ) : (
        <>
          <CinderThread className="min-h-0 flex-1" />
          <CinderComposer />
        </>
      )}
    </>
  );

  if (isMobile) {
    return (
      <aside
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={t("panelLabel")}
        onKeyDown={onKeyDown}
        className="fixed inset-0 z-50 flex flex-col bg-background"
      >
        {body}
      </aside>
    );
  }

  return (
    <aside
      ref={ref}
      role="complementary"
      aria-label={t("panelLabel")}
      onKeyDown={onKeyDown}
      className="flex h-full w-[420px] shrink-0 flex-col border-l border-border bg-background"
    >
      {body}
    </aside>
  );
}
