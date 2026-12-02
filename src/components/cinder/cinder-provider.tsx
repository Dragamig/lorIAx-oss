"use client";

import { CLOSE_CHAT_PANEL_EVENT, CLOSE_CINDER_PANEL_EVENT } from "@/lib/panel-events";
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import type { UIMessage } from "ai";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/i18n/routing";
import { useIsMobile } from "@/hooks/use-mobile";
import { buildPageContext } from "./page-context";
import { CinderHttpError, errorKeyOf } from "./cinder-error";
import { useConversations, type ConversationSummary } from "./use-conversations";
import { usePendingProposals } from "./use-pending-proposals";
import { useCinderEnabled } from "./use-cinder-enabled";
import { CINDER_INPUT_ATTR, isCinderShortcut, isMacPlatform, isTypingElsewhere } from "./cinder-shortcut";

const STORAGE_KEY = "cinder:panel-open";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isFullPath(path: string): boolean {
  return path === "/ai" || path.startsWith("/ai/");
}

export type CinderApi = {
  messages: UIMessage[];
  status: "ready" | "submitted" | "streaming" | "error";
  error: Error | undefined;
  isBusy: boolean;
  interruptedId: string | null;
  draft: string;
  setDraft(v: string): void;
  /** Vrai si le message part ; faux s'il est refusé (vide, flux en cours, conversation en chargement) : le brouillon doit alors rester. */
  send(text: string): boolean;
  stop(): void;
  regenerate(): void;
  newConversation(): void;
  conversationId: string | null;
  conversationTitle: string | null;
  historyStatus: "loading" | "ready" | "error";
  /** Dernière conversation demandée à l'ouverture (pour « Réessayer » après un échec). */
  requestedConversationId: string | null;
  /** Vrai si la conversation est ouverte (faux : introuvable, erreur ou remplacée par une demande plus récente). */
  openConversation(id: string): Promise<boolean>;
  /** Vrai si le titre est enregistré ; faux sur échec (toast déjà affiché). */
  renameConversation(id: string, title: string): Promise<boolean>;
  /** Vrai si la conversation est supprimée (404 compris) ; faux sur échec (toast déjà affiché). */
  deleteConversation(id: string): Promise<boolean>;
  conversations: ConversationSummary[];
  /** Chargement initial de la liste d'historique. */
  conversationsLoading: boolean;
  /** Échec de chargement de la liste d'historique. */
  conversationsError: boolean;
  query: string;
  setQuery(q: string): void;
  reloadConversations(): void;
  /** Propositions en attente de l'utilisateur. */
  pendingCount: number;
  panelOpen: boolean;
  /** Compteur des ouvertures demandées (openPanel, togglePanel, collapse) : seul déclencheur du focus du panneau. */
  focusRequest: number;
  openPanel(): void;
  closePanel(): void;
  togglePanel(): void;
  expand(): void;
  collapse(): void;
};

const CinderContext = createContext<CinderApi | null>(null);

function readStoredOpen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeStoredOpen(open: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, String(open));
  } catch {
    // storage blocked: the in-memory state still works
  }
}

/** Suit le paramètre `c` de l'URL (navigation client, retour arrière) ; isolé pour la frontière Suspense. */
function SearchParamWatcher({ pathname, onChange }: { pathname: string; onChange: (r: { pathname: string; c: string | null }) => void }) {
  const c = useSearchParams()?.get("c") ?? null;
  useEffect(() => {
    onChange({ pathname, c });
  }, [pathname, c, onChange]);
  return null;
}

export function CinderProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("cinder");
  const router = useRouter();
  const pathname = usePathname();
  const isMobile = useIsMobile();

  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);
  const messagesRef = useRef<UIMessage[]>([]);
  const conversationIdRef = useRef<string | null>(null);
  const [conversationId, setConversationIdState] = useState<string | null>(null);
  const [titleOverride, setTitleOverride] = useState<string | null>(null);
  const [historyStatus, setHistoryStatusState] = useState<"loading" | "ready" | "error">("ready");
  const setHistoryStatus = useCallback((v: "loading" | "ready" | "error") => {
    historyStatusRef.current = v;
    setHistoryStatusState(v);
  }, []);
  const [requestedConversationId, setRequestedConversationId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const openRequestRef = useRef(0);
  const historyStatusRef = useRef<"loading" | "ready" | "error">("ready");
  // Liste chargée à la demande : seulement quand le panneau ou la vue plein écran est visible.
  const listWanted = open || pathname.startsWith("/ai");
  const { conversations, query, setQuery, reloadConversations, isLoading: conversationsLoading, error: conversationsListError } = useConversations(listWanted);
  const conversationsError = Boolean(conversationsListError);
  const reloadRef = useRef(reloadConversations);
  useEffect(() => {
    reloadRef.current = reloadConversations;
  }, [reloadConversations]);
  const setConversationId = useCallback((id: string | null) => {
    conversationIdRef.current = id;
    setConversationIdState(id);
  }, []);
  const returnToRef = useRef<string | null>(null);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // The route ref is only read in the request callback at send time, never during render.
  const [transport] = useState(
    () =>
      new DefaultChatTransport({
        api: "/api/ai/chat",
        // Le statut HTTP voyage dans l'erreur, jamais le corps de la réponse.
        fetch: async (input, init) => {
          const response = await fetch(input, init);
          if (!response.ok) throw new CinderHttpError(response.status);
          const id = response.headers?.get?.("x-conversation-id");
          if (id) {
            conversationIdRef.current = id;
            setConversationIdState(id);
            reloadRef.current();
          }
          return response;
        },
        // Mode historique : seul le dernier message part, jamais le tableau.
        prepareSendMessagesRequest: ({ messages }) => {
          const context = buildPageContext(pathnameRef.current, document.title);
          const last = messages[messages.length - 1];
          const id = conversationIdRef.current;
          return {
            body: id === null ? { newConversation: true, message: last, context } : { conversationId: id, message: last, context },
          };
        },
      }),
  );

  const enabled = useCinderEnabled();
  const { count: pendingCount, refresh: refreshPending } = usePendingProposals(enabled);
  const refreshPendingRef = useRef(refreshPending);
  useEffect(() => {
    refreshPendingRef.current = refreshPending;
  }, [refreshPending]);

  const { messages, status, error, sendMessage, stop, setMessages } = useChat({
    transport,
    onFinish: () => {
      reloadRef.current();
      refreshPendingRef.current();
    },
    onError: (e) => {
      refreshPendingRef.current();
      toast.error(tRef.current(errorKeyOf(e)), { position: "top-center" });
    },
  });
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const isBusy = status === "submitted" || status === "streaming";

  const [draft, setDraft] = useState("");
  const [interruptedId, setInterruptedId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const userChoseRef = useRef(false);

  useEffect(() => {
    if (userChoseRef.current || isMobile) return;
    // useIsMobile is false until its own effect runs: ask the viewport directly.
    if (typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px)").matches) return;
    setOpen(readStoredOpen());
  }, [isMobile]);

  useEffect(() => {
    if (isMobile && !userChoseRef.current) setOpen(false);
  }, [isMobile]);

  const setPanel = useCallback((value: boolean) => {
    userChoseRef.current = true;
    setOpen(value);
    writeStoredOpen(value);
  }, []);

  const openPanel = useCallback(() => {
    setPanel(true);
    setFocusRequest((n) => n + 1);
  }, [setPanel]);
  const closePanel = useCallback(() => setPanel(false), [setPanel]);
  const togglePanel = useCallback(() => {
    setPanel(!open);
    if (!open) setFocusRequest((n) => n + 1);
  }, [setPanel, open]);

  // Ouverture du panneau : relecture des propositions en attente.
  useEffect(() => {
    if (!open) return;
    refreshPendingRef.current();
    // Même bord droit que la messagerie : elle se ferme quand Cinder s'ouvre.
    window.dispatchEvent(new CustomEvent(CLOSE_CHAT_PANEL_EVENT));
  }, [open]);

  // La messagerie s'ouvre sur le même bord droit : Cinder se ferme (sans réémettre).
  useEffect(() => {
    const onClose = () => setPanel(false);
    window.addEventListener(CLOSE_CINDER_PANEL_EVENT, onClose);
    return () => window.removeEventListener(CLOSE_CINDER_PANEL_EVENT, onClose);
  }, [setPanel]);

  const enabledRef = useRef(enabled);
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);
  const togglePanelRef = useRef(togglePanel);
  useEffect(() => {
    togglePanelRef.current = togglePanel;
  }, [togglePanel]);

  // Ctrl+Maj+L : bascule le panneau ; sur /ai, amène seulement le focus dans la saisie.
  useEffect(() => {
    const mac = isMacPlatform();
    const onKey = (e: KeyboardEvent) => {
      if (!isCinderShortcut(e, mac) || !enabledRef.current) return;
      if (isTypingElsewhere(document.activeElement)) return;
      e.preventDefault();
      if (isFullPath(pathnameRef.current)) {
        document.querySelector<HTMLElement>(`[${CINDER_INPUT_ATTR}]`)?.focus();
        return;
      }
      togglePanelRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const send = useCallback(
    (text: string): boolean => {
      const clean = text.trim();
      if (!clean || isBusy || historyStatusRef.current === "loading") return false;
      setInterruptedId(null);
      sendMessage({ text: clean });
      return true;
    },
    [isBusy, sendMessage],
  );

  const handleStop = useCallback(() => {
    stop();
    const last = messages[messages.length - 1];
    // Pendant `submitted`, la question reste sans réponse : on la marque pour proposer « Régénérer ».
    setInterruptedId(isBusy && last ? last.id : null);
  }, [stop, messages, isBusy]);

  const handleRegenerate = useCallback(() => {
    const lastUser = [...messagesRef.current].reverse().find((m) => m.role === "user");
    const text = lastUser?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
    send(text);
  }, [send]);

  const resetToNew = useCallback((keepDraft = false) => {
    openRequestRef.current += 1;
    setConversationId(null);
    setTitleOverride(null);
    setHistoryStatus("ready");
    setMessages([]);
    if (!keepDraft) setDraft("");
    setInterruptedId(null);
  }, [setConversationId, setHistoryStatus, setMessages]);

  const openConversation = useCallback(
    async (id: string): Promise<boolean> => {
      if (isBusy) stop();
      const request = ++openRequestRef.current;
      setRequestedConversationId(id);
      setHistoryStatus("loading");
      try {
        const res = await fetch(`/api/ai/conversations/${encodeURIComponent(id)}`);
        if (request !== openRequestRef.current) return false;
        if (res.status === 404) {
          resetToNew(true);
          toast.error(tRef.current("conversationNotFound"), { position: "top-center" });
          reloadRef.current();
          return false;
        }
        if (!res.ok) throw new CinderHttpError(res.status);
        const data = (await res.json()) as { id: string; title: string; messages: UIMessage[] };
        if (request !== openRequestRef.current) return false;
        setMessages(data.messages);
        setConversationId(data.id);
        setTitleOverride(data.title);
        setInterruptedId(null);
        setHistoryStatus("ready");
        return true;
      } catch (e) {
        if (request !== openRequestRef.current) return false;
        setHistoryStatus("error");
        toast.error(tRef.current(errorKeyOf(e instanceof Error ? e : new Error())), { position: "top-center" });
        return false;
      }
    },
    [isBusy, stop, setMessages, setConversationId, setHistoryStatus, resetToNew],
  );

  const newConversation = useCallback(() => {
    const previousId = conversationIdRef.current;
    if (messages.length === 0 && previousId === null) return;
    const previousMessages = messages;
    const previousDraft = draft;
    if (isBusy) stop();
    resetToNew();
    toast(t("newConversationUndone"), {
      position: "top-center",
      action: {
        label: t("undo"),
        onClick: () => {
          if (messagesRef.current.length > 0 || conversationIdRef.current !== null) return;
          if (previousId !== null) void openConversation(previousId);
          else setMessages(previousMessages);
          setDraft(previousDraft);
        },
      },
    });
  }, [messages, draft, isBusy, stop, resetToNew, openConversation, setMessages, t]);

  const renameConversation = useCallback(
    async (id: string, title: string): Promise<boolean> => {
      const previous =
        (id === conversationIdRef.current ? titleOverride : null) ?? conversations.find((c) => c.id === id)?.title ?? null;
      const patch = async (value: string) => {
        const res = await fetch(`/api/ai/conversations/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: value }),
        });
        if (!res.ok) throw new CinderHttpError(res.status);
        const data = (await res.json()) as { title: string };
        if (id === conversationIdRef.current) setTitleOverride(data.title);
        reloadRef.current();
      };
      try {
        await patch(title);
      } catch (e) {
        toast.error(tRef.current(errorKeyOf(e instanceof Error ? e : new Error())), { position: "top-center" });
        return false;
      }
      toast(tRef.current("conversationRenamed"), {
        position: "top-center",
        action:
          previous === null
            ? undefined
            : {
                label: tRef.current("undo"),
                onClick: () => {
                  patch(previous).catch(() => {
                    toast.error(tRef.current("errors.generic"), { position: "top-center" });
                  });
                },
              },
      });
      return true;
    },
    [titleOverride, conversations],
  );

  const deleteConversation = useCallback(
    async (id: string): Promise<boolean> => {
      const isCurrent = id === conversationIdRef.current;
      if (isCurrent && isBusy) stop();
      try {
        const res = await fetch(`/api/ai/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
        if (!res.ok && res.status !== 404) throw new CinderHttpError(res.status);
      } catch (e) {
        toast.error(tRef.current(errorKeyOf(e instanceof Error ? e : new Error())), { position: "top-center" });
        return false;
      }
      if (isCurrent && conversationIdRef.current === id) resetToNew();
      reloadRef.current();
      toast(tRef.current("conversationDeleted"), { position: "top-center" });
      return true;
    },
    [isBusy, stop, resetToNew],
  );

  const conversationTitle =
    conversationId === null ? null : (titleOverride ?? conversations.find((c) => c.id === conversationId)?.title ?? null);

  const expand = useCallback(() => {
    returnToRef.current = pathnameRef.current + window.location.search;
    const id = conversationIdRef.current;
    router.push(id ? `/ai?c=${encodeURIComponent(id)}` : "/ai");
  }, [router]);

  const collapse = useCallback(() => {
    setPanel(true);
    setFocusRequest((n) => n + 1);
    router.push(returnToRef.current ?? "/");
  }, [router, setPanel]);

  // Arrivée sur /ai?c=<id> (lien direct, rechargement, navigation client, retour arrière).
  // La requête n'est connue que pour la page où le watcher l'a lue : sinon (navigation en cours) undefined.
  const [searchReport, setSearchReport] = useState<{ pathname: string; c: string | null } | undefined>(undefined);
  const searchC = searchReport && searchReport.pathname === pathname ? searchReport.c : undefined;
  const arrivalPendingRef = useRef(false);
  const [arrivalTick, setArrivalTick] = useState(0);
  const openRef = useRef(openConversation);
  useEffect(() => {
    openRef.current = openConversation;
  }, [openConversation]);
  const onFull = isFullPath(pathname);
  useEffect(() => {
    if (!onFull || searchC === undefined || searchC === null) return;
    if (searchC === conversationIdRef.current) return;
    if (!UUID_RE.test(searchC)) {
      resetToNew(true);
      toast.error(tRef.current("conversationNotFound"), { position: "top-center" });
      router.replace("/ai");
      return;
    }
    arrivalPendingRef.current = true;
    void openRef.current(searchC).finally(() => {
      arrivalPendingRef.current = false;
      setArrivalTick((n) => n + 1);
    });
  }, [onFull, searchC, router, resetToNew]);

  // Sur /ai, l'URL suit la conversation courante (une conversation nouvelle retire `c`).
  useEffect(() => {
    if (!onFull || searchC === undefined || arrivalPendingRef.current) return;
    if ((conversationId ?? null) === searchC) return;
    router.replace(conversationId ? `/ai?c=${encodeURIComponent(conversationId)}` : "/ai");
  }, [onFull, conversationId, searchC, router, arrivalTick]);

  const value = useMemo<CinderApi>(
    () => ({
      messages,
      status,
      error,
      isBusy,
      interruptedId,
      draft,
      setDraft,
      send,
      stop: handleStop,
      regenerate: handleRegenerate,
      newConversation,
      conversationId,
      conversationTitle,
      historyStatus,
      requestedConversationId,
      openConversation,
      renameConversation,
      deleteConversation,
      conversations,
      conversationsLoading,
      conversationsError,
      query,
      setQuery,
      reloadConversations,
      pendingCount,
      panelOpen: open,
      focusRequest,
      openPanel,
      closePanel,
      togglePanel,
      expand,
      collapse,
    }),
    [messages, status, error, isBusy, interruptedId, draft, send, handleStop, handleRegenerate, newConversation, conversationId, conversationTitle, historyStatus, requestedConversationId, openConversation, renameConversation, deleteConversation, conversations, conversationsLoading, conversationsError, query, setQuery, reloadConversations, pendingCount, open, focusRequest, openPanel, closePanel, togglePanel, expand, collapse],
  );

  return <CinderContext.Provider value={value}>
      <Suspense fallback={null}>
        <SearchParamWatcher pathname={pathname} onChange={setSearchReport} />
      </Suspense>
      {children}
    </CinderContext.Provider>;
}

export function useCinder(): CinderApi {
  const ctx = useContext(CinderContext);
  if (!ctx) throw new Error("useCinder must be used inside CinderProvider");
  return ctx;
}
