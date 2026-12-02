"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Check, History, MessageSquare, Pencil, Plus, RotateCw, Search, Trash2, X } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { DESTRUCTIVE_TEXT_AA } from "@/lib/ui/destructive-aa";
import { useCinder } from "./cinder-provider";
import { DeleteConversationDialog } from "./delete-conversation-dialog";

type Props = {
  context: "panel" | "full";
  /** Appelé après l'ouverture d'une conversation (ex. fermer un volet). */
  onOpened?: () => void;
};

const MAX_TITLE = 60;
const iconBtn =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50";
const textBtn =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function relativeDate(iso: string, locale: string): string {
  const diffSec = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  if (Number.isNaN(diffSec)) return "";
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), "day");
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(iso));
}

/** Liste d'historique partagée entre le panneau et la page plein écran. */
export function CinderHistory({ context, onOpened }: Props) {
  const t = useTranslations("cinder");
  const th = useTranslations("cinder.history");
  const locale = useLocale();
  const api = useCinder();
  const {
    conversations,
    conversationsLoading,
    conversationsError,
    conversationId,
    query,
    setQuery,
    newConversation,
    openConversation,
    renameConversation,
    deleteConversation,
    reloadConversations,
  } = api;

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [renameError, setRenameError] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  type FocusTarget = { kind: "rename" | "delete" | "open"; id: string } | { kind: "search" };
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);

  const unavailable = conversationsError && conversations.length === 0;
  const loading = conversationsLoading && conversations.length === 0;

  useEffect(() => {
    if (!focusTarget) return;
    const timer = setTimeout(() => {
      const el =
        focusTarget.kind === "search"
          ? searchRef.current
          : rootRef.current?.querySelector<HTMLElement>(`[data-row-id="${focusTarget.id}"] [data-action="${focusTarget.kind}"]`);
      (el ?? searchRef.current)?.focus();
      setFocusTarget(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [focusTarget]);

  async function open(id: string) {
    if (await openConversation(id)) onOpened?.();
  }

  function startNew() {
    newConversation();
    onOpened?.();
  }

  function startRename(id: string, title: string) {
    setRenamingId(id);
    setDraft(title);
    setRenameError(false);
  }

  function stopRename() {
    setRenamingId(null);
    setRenameError(false);
  }

  async function commitRename(id: string) {
    const title = draft.trim();
    if (title === "") {
      setRenameError(true);
      return;
    }
    let ok = false;
    try {
      ok = await renameConversation(id, title);
    } catch {
      ok = false;
    }
    // Échec : l'éditeur reste ouvert avec le titre saisi.
    if (!ok) return;
    stopRename();
    setFocusTarget({ kind: "rename", id });
  }

  function cancelRename(id: string) {
    stopRename();
    setFocusTarget({ kind: "rename", id });
  }

  async function confirmDelete() {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    const index = conversations.findIndex((c) => c.id === target.id);
    const neighbour = conversations[index + 1] ?? conversations[index - 1];
    let ok = false;
    try {
      ok = await deleteConversation(target.id);
    } catch {
      ok = false;
    }
    // Échec : la ligne existe toujours, le focus revient à son bouton Supprimer.
    if (!ok) {
      setFocusTarget({ kind: "delete", id: target.id });
      return;
    }
    setFocusTarget(neighbour ? { kind: "open", id: neighbour.id } : { kind: "search" });
  }

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="flex flex-col gap-1 px-2" aria-busy="true" aria-label={th("loading")} role="status">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} data-skeleton className="h-[52px] shrink-0 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
        ))}
      </div>
    );
  } else if (unavailable) {
    body = (
      <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm">
        <AlertTriangle className="size-5 text-muted-foreground" aria-hidden="true" />
        <b>{th("unavailable")}</b>
        <Hint label={th("retryHint")}>
          <button type="button" aria-label={t("retry")} onClick={reloadConversations} className={textBtn}>
            <RotateCw className="size-4" aria-hidden="true" />
            {t("retry")}
          </button>
        </Hint>
      </div>
    );
  } else if (conversations.length === 0 && query.trim() === "") {
    body = (
      <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm">
        <History className="size-5 text-muted-foreground" aria-hidden="true" />
        <b>{th("empty")}</b>
        <Hint label={th("startHint")}>
          <button type="button" aria-label={t("newConversation")} onClick={startNew} className={textBtn}>
            <Plus className="size-4" aria-hidden="true" />
            {t("newConversation")}
          </button>
        </Hint>
      </div>
    );
  } else if (conversations.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm">
        <Search className="size-5 text-muted-foreground" aria-hidden="true" />
        <b>{th("noResult")}</b>
        <Hint label={th("clearSearch")}>
          <button type="button" aria-label={th("clearSearch")} onClick={() => setQuery("")} className={textBtn}>
            <X className="size-4" aria-hidden="true" />
            {th("clearSearch")}
          </button>
        </Hint>
      </div>
    );
  } else {
    body = (
      <div role="list" aria-label={th("list")} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2">
        {conversations.map((conv) => {
          const c = conv.title.trim() === "" ? { ...conv, title: t("newConversation") } : conv;
          const current = c.id === conversationId;
          const rowCls = `relative flex h-[52px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 pr-1.5 ${
            current || renamingId === c.id ? "border-ring bg-accent" : "border-transparent hover:bg-accent"
          }`;
          if (renamingId === c.id) {
            return (
              <div key={c.id} role="listitem" data-row-id={c.id} className={rowCls}>
                <div className="flex min-w-0 flex-1 flex-col">
                  <input
                    autoFocus
                    value={draft}
                    maxLength={MAX_TITLE}
                    aria-label={th("renameField")}
                    aria-invalid={renameError || undefined}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      setRenameError(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void commitRename(c.id);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        e.nativeEvent.stopImmediatePropagation();
                        cancelRename(c.id);
                      }
                    }}
                    className="h-7 w-full min-w-0 rounded-md border border-ring bg-background px-2 text-sm"
                  />
                  {renameError ? (
                    <span role="alert" className={`text-xs ${DESTRUCTIVE_TEXT_AA}`}>
                      {th("titleRequired")}
                    </span>
                  ) : null}
                </div>
                <Hint label={`${th("renameConfirm")} (${th("enterKey")})`} align="end">
                  <button type="button" aria-label={th("renameConfirm")} onClick={() => void commitRename(c.id)} className={iconBtn}>
                    <Check className="size-4" aria-hidden="true" />
                  </button>
                </Hint>
                <Hint label={`${th("renameCancel")} (${t("escapeKey")})`} align="end">
                  <button type="button" aria-label={th("renameCancel")} onClick={() => cancelRename(c.id)} className={iconBtn}>
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </Hint>
              </div>
            );
          }
          return (
            <div key={c.id} role="listitem" data-row-id={c.id} className={`group ${rowCls}`}>
              <Hint label={c.title} className="min-w-0 flex-1">
                <button
                  type="button"
                  data-action="open"
                  aria-label={th("open", { title: c.title })}
                  aria-current={current ? "true" : undefined}
                  onClick={() => void open(c.id)}
                  className="flex h-[50px] min-w-0 flex-1 flex-col items-start justify-center gap-0.5 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span className="flex w-full items-center gap-1.5">
                    <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <b className="min-w-0 truncate text-[0.8125rem] font-semibold">{c.title}</b>
                  </span>
                  <span className="w-full truncate pl-5 text-[0.6875rem] text-muted-foreground">{relativeDate(c.lastMessageAt, locale)}</span>
                </button>
              </Hint>
              <div className="flex gap-0.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                <Hint label={th("rename")}>
                  <button type="button" data-action="rename" aria-label={th("rename")} onClick={() => startRename(c.id, c.title)} className={iconBtn}>
                    <Pencil className="size-4" aria-hidden="true" />
                  </button>
                </Hint>
                <Hint label={th("delete")} align="end">
                  <button
                    type="button"
                    data-action="delete"
                    aria-label={th("delete")}
                    onClick={() => setPendingDelete({ id: c.id, title: c.title })}
                    className={iconBtn}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </Hint>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col" data-context={context}>
      <div className="flex items-center gap-1.5 p-2.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder={th("searchPlaceholder")}
            aria-label={th("searchLabel")}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 w-full rounded-md border border-border bg-background pr-8 pl-8 text-sm [&::-webkit-search-cancel-button]:hidden"
          />
          {query !== "" ? (
            <span className="absolute top-1/2 right-0.5 -translate-y-1/2">
              <Hint label={th("clearField")} align="end">
                <button
                  type="button"
                  aria-label={th("clearField")}
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                  className={iconBtn}
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </Hint>
            </span>
          ) : null}
        </div>
        <Hint label={t("newConversation")} align="end">
          <button type="button" aria-label={t("newConversation")} onClick={startNew} className={`${iconBtn} size-8 border border-border`}>
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </Hint>
      </div>
      <p aria-live="polite" role="status" className="sr-only">
        {query.trim() !== "" && !loading && !unavailable ? th("resultsCount", { count: conversations.length }) : ""}
      </p>
      {body}
      <DeleteConversationDialog
        title={pendingDelete?.title ?? null}
        onCancel={() => {
          if (pendingDelete) setFocusTarget({ kind: "delete", id: pendingDelete.id });
          setPendingDelete(null);
        }} onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
