// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

type ChatState = {
  messages: Array<{ id: string; role: string; parts: unknown[] }>;
  status: "ready" | "submitted" | "streaming" | "error";
};
const chat = vi.hoisted(() => ({
  state: { messages: [], status: "ready" } as ChatState,
  sendMessage: vi.fn(),
  stop: vi.fn(),
  regenerate: vi.fn(),
  setMessages: vi.fn(),
  transportOptions: undefined as undefined | { api: string; fetch: (i: string, init?: unknown) => Promise<Response>; prepareSendMessagesRequest: (a: { messages: unknown[] }) => { body: Record<string, unknown> } },
  chatOptions: undefined as undefined | { onError?: (e: Error) => void; onFinish?: () => void },
}));
const nav = vi.hoisted(() => {
  const push = vi.fn();
  const replace = vi.fn();
  return { push, replace, search: "", router: { push, replace }, pathname: "/bases/abc", mobile: false };
});
const swrData = vi.hoisted(() => ({ value: undefined as unknown, conversations: undefined as unknown }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));

vi.mock("@ai-sdk/react", () => ({
  useChat: (opts: { transport: unknown; onError?: (e: Error) => void; onFinish?: () => void }) => {
    chat.chatOptions = opts;
    return { ...chat.state, sendMessage: chat.sendMessage, stop: chat.stop, regenerate: chat.regenerate, setMessages: chat.setMessages };
  },
}));
vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(o: typeof chat.transportOptions) {
      chat.transportOptions = o;
    }
  },
}));
const swrMutate = vi.hoisted(() => vi.fn());
const swrKeys = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("swr", () => ({
  default: (key: string | null) => {
    if (typeof key === "string" && key.startsWith("/api/ai/conversations")) swrKeys.list.push(key);
    if (key === null) swrKeys.list.push(null);
    return { data: key?.startsWith?.("/api/ai/conversations") ? swrData.conversations : swrData.value, mutate: swrMutate };
  },
}));
vi.mock("sonner", () => ({ toast: toastFn }));
const tStable = vi.hoisted(() => (k: string) => k);
vi.mock("next-intl", () => ({ useTranslations: () => tStable }));
vi.mock("@/i18n/routing", () => ({
  useRouter: () => nav.router,
  usePathname: () => nav.pathname,
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(nav.search) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => nav.mobile }));

import { CinderProvider, useCinder } from "../cinder-provider";
import { CinderHttpError } from "../cinder-error";
import { useCinderEnabled } from "../use-cinder-enabled";

const wrapper = ({ children }: { children: ReactNode }) => <CinderProvider>{children}</CinderProvider>;
const msg = (id: string, role = "assistant") => ({ id, role, parts: [] });

function mockStorage(impl: Partial<Storage> & { store?: Record<string, string> }) {
  const store = impl.store ?? {};
  vi.stubGlobal("localStorage", {
    getItem: impl.getItem ?? ((k: string) => store[k] ?? null),
    setItem: impl.setItem ?? ((k: string, v: string) => void (store[k] = v)),
    removeItem: vi.fn(),
  });
}

beforeEach(() => {
  chat.state = { messages: [], status: "ready" };
  chat.sendMessage.mockClear();
  chat.stop.mockClear();
  chat.regenerate.mockClear();
  chat.setMessages.mockClear();
  nav.push.mockClear();
  nav.replace.mockClear();
  nav.search = "";
  nav.pathname = "/bases/abc";
  nav.mobile = false;
  toastFn.mockClear();
  toastFn.error.mockClear();
  swrMutate.mockClear();
  swrKeys.list = [];
  swrData.conversations = undefined;
  document.title = "Titre";
  mockStorage({});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CinderProvider transport", () => {
  it("premier envoi sans id : newConversation et dernier message, jamais le tableau", () => {
    renderHook(() => useCinder(), { wrapper });
    const o = chat.transportOptions!;
    expect(o.api).toBe("/api/ai/chat");
    const msgs = [msg("1", "user")];
    const { body } = o.prepareSendMessagesRequest({ messages: msgs });
    expect(body).toEqual({ newConversation: true, message: msgs[0], context: "/bases/abc (Titre)" });
    expect(body).not.toHaveProperty("messages");
    expect(body).not.toHaveProperty("conversationId");
  });
  it("l'en-tete x-conversation-id fixe l'id, recharge la liste, et le second envoi poste conversationId", async () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    const res = { ok: true, status: 200, headers: new Headers({ "x-conversation-id": "c1" }) };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
    await act(async () => {
      await chat.transportOptions!.fetch("/api/ai/chat", {});
    });
    expect(result.current.conversationId).toBe("c1");
    expect(swrMutate).toHaveBeenCalled();
    const msgs = [msg("1", "user"), msg("2"), msg("3", "user")];
    const { body } = chat.transportOptions!.prepareSendMessagesRequest({ messages: msgs });
    expect(body).toEqual({ conversationId: "c1", message: msgs[2], context: "/bases/abc (Titre)" });
    expect(body).not.toHaveProperty("messages");
  });
  it("onFinish recharge la liste", () => {
    renderHook(() => useCinder(), { wrapper });
    act(() => chat.chatOptions!.onFinish!());
    expect(swrMutate).toHaveBeenCalled();
  });
});

describe("erreurs de transport", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("une reponse non ok leve une erreur typee portant le statut, sans le texte serveur", async () => {
    renderHook(() => useCinder(), { wrapper });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429, text: async () => "Trop de requêtes" }));
    const err = await chat.transportOptions!.fetch("/api/ai/chat", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CinderHttpError);
    expect((err as CinderHttpError).status).toBe(429);
    expect((err as Error).message).not.toContain("Trop");
  });
  it("une reponse ok est rendue telle quelle", async () => {
    renderHook(() => useCinder(), { wrapper });
    const res = { ok: true, status: 200, headers: new Headers() };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
    await expect(chat.transportOptions!.fetch("/api/ai/chat", {})).resolves.toBe(res);
  });
  it("onError declenche un seul toast d'erreur traduit, en haut au centre", () => {
    renderHook(() => useCinder(), { wrapper });
    act(() => chat.chatOptions!.onError!(new CinderHttpError(503)));
    expect(toastFn.error).toHaveBeenCalledTimes(1);
    expect(toastFn.error).toHaveBeenCalledWith("errors.notConfigured", { position: "top-center" });
  });
  it("un rerendu ne rejoue pas le toast", () => {
    const { rerender } = renderHook(() => useCinder(), { wrapper });
    act(() => chat.chatOptions!.onError!(new Error("x")));
    rerender();
    rerender();
    expect(toastFn.error).toHaveBeenCalledTimes(1);
  });
});

describe("send", () => {
  it("ignore un texte d'espaces", () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.send("   "));
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });
  it("n'envoie rien pendant isBusy", () => {
    chat.state.status = "streaming";
    const { result } = renderHook(() => useCinder(), { wrapper });
    expect(result.current.isBusy).toBe(true);
    act(() => result.current.send("bonjour"));
    expect(chat.sendMessage).not.toHaveBeenCalled();
  });
  it("envoie le texte nettoye", () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.send(" bonjour "));
    expect(chat.sendMessage).toHaveBeenCalledWith({ text: "bonjour" });
  });
  it("rend true si le message part, false sinon (vide, occupe)", () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    let ok: boolean | undefined;
    act(() => {
      ok = result.current.send("bonjour");
    });
    expect(ok).toBe(true);
    act(() => {
      ok = result.current.send("   ");
    });
    expect(ok).toBe(false);
  });
  it("rend false pendant isBusy", () => {
    chat.state.status = "streaming";
    const { result } = renderHook(() => useCinder(), { wrapper });
    let ok: boolean | undefined;
    act(() => {
      ok = result.current.send("bonjour");
    });
    expect(ok).toBe(false);
  });
});

describe("stop et regenerate", () => {
  it("stop fixe interruptedId sur le dernier message assistant, regenerate l'efface et renvoie la derniere question", () => {
    chat.state.messages = [{ id: "u1", role: "user", parts: [{ type: "text", text: "question" }] }, msg("a1")];
    chat.state.status = "streaming";
    const { result, rerender } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.stop());
    expect(chat.stop).toHaveBeenCalled();
    expect(result.current.interruptedId).toBe("a1");
    chat.state.status = "ready";
    rerender();
    act(() => result.current.regenerate());
    expect(chat.regenerate).not.toHaveBeenCalled();
    expect(chat.sendMessage).toHaveBeenCalledWith({ text: "question" });
    expect(result.current.interruptedId).toBeNull();
  });
});

describe("stop hors tour courant", () => {
  it("pendant submitted, la question sans reponse est marquee interrompue (pas la reponse precedente)", () => {
    chat.state.messages = [msg("a0"), msg("u1", "user")];
    chat.state.status = "submitted";
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.stop());
    expect(result.current.interruptedId).toBe("u1");
  });
  it("sans flux en cours, rien n'est marque", () => {
    chat.state.messages = [msg("a0"), msg("u1", "user")];
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.stop());
    expect(result.current.interruptedId).toBeNull();
  });
});

describe("newConversation", () => {
  it("arrete le flux en cours avant de vider", () => {
    chat.state.messages = [msg("u1", "user"), msg("a1")];
    chat.state.status = "streaming";
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.newConversation());
    expect(chat.stop).toHaveBeenCalled();
    expect(chat.stop.mock.invocationCallOrder[0]).toBeLessThan(chat.setMessages.mock.invocationCallOrder[0]);
  });
  it("Annuler ne restaure rien si un message a ete envoye depuis", () => {
    chat.state.messages = [msg("u1", "user"), msg("a1")];
    const { result, rerender } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.newConversation());
    chat.setMessages.mockClear();
    chat.state.messages = [msg("u2", "user")];
    rerender();
    act(() => toastFn.mock.calls[0][1].action.onClick());
    expect(chat.setMessages).not.toHaveBeenCalled();
  });
  it("ne fait rien si la conversation est vide", () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.newConversation());
    expect(chat.setMessages).not.toHaveBeenCalled();
    expect(toastFn).not.toHaveBeenCalled();
  });
  it("vide puis restaure via Annuler", () => {
    const previous = [msg("u1", "user"), msg("a1")];
    chat.state.messages = previous;
    const { result, rerender } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.setDraft("brouillon"));
    act(() => result.current.newConversation());
    chat.state.messages = [];
    rerender();
    expect(chat.setMessages).toHaveBeenCalledWith([]);
    expect(result.current.draft).toBe("");
    const action = toastFn.mock.calls[0][1].action;
    expect(action.label).toBe("undo");
    act(() => action.onClick());
    expect(chat.setMessages).toHaveBeenLastCalledWith(previous);
    expect(result.current.draft).toBe("brouillon");
  });
});

function jsonRes(status: number, body: unknown = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, headers: new Headers() };
}

describe("historique", () => {
  it("openConversation charge et rend les messages avec metadata.status", async () => {
    const msgs = [{ id: "a1", role: "assistant", parts: [], metadata: { status: "interrupted" } }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(200, { id: "c1", title: "Titre c1", messages: msgs })));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation("c1");
    });
    expect(chat.setMessages).toHaveBeenCalledWith(msgs);
    expect(result.current.conversationId).toBe("c1");
    expect(result.current.conversationTitle).toBe("Titre c1");
    expect(result.current.historyStatus).toBe("ready");
  });
  it("404 a l'ouverture : toast generique et nouvelle conversation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(404, { error: "Introuvable" })));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation("c1");
    });
    expect(toastFn.error).toHaveBeenCalledWith("conversationNotFound", { position: "top-center" });
    expect(result.current.conversationId).toBeNull();
    expect(chat.setMessages).toHaveBeenCalledWith([]);
  });
  it("echec reseau a l'ouverture : etat error et toast generique", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("net")));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation("c1");
    });
    expect(result.current.historyStatus).toBe("error");
    expect(toastFn.error).toHaveBeenCalledWith("errors.generic", { position: "top-center" });
  });
  it("ouvrir pendant un flux appelle stop", async () => {
    chat.state.status = "streaming";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(200, { id: "c1", title: "t", messages: [] })));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation("c1");
    });
    expect(chat.stop).toHaveBeenCalled();
  });
  it("newConversation sur une conversation ouverte : Annuler rouvre la conversation et rend le brouillon", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { id: "c1", title: "t", messages: [msg("a1")] }));
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation("c1");
    });
    chat.state.messages = [msg("a1")];
    rerender();
    act(() => result.current.setDraft("brouillon"));
    act(() => result.current.newConversation());
    expect(result.current.conversationId).toBeNull();
    expect(result.current.draft).toBe("");
    chat.state.messages = [];
    rerender();
    fetchMock.mockClear();
    await act(async () => {
      toastFn.mock.calls[0][1].action.onClick();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/conversations/c1");
    expect(result.current.conversationId).toBe("c1");
    expect(result.current.draft).toBe("brouillon");
  });
  it("renameConversation appelle PATCH et Annuler renvoie l'ancien titre", async () => {
    swrData.conversations = { conversations: [{ id: "c1", title: "Ancien", lastMessageAt: "2026-11-27T10:00:00.000Z" }] };
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { id: "c1", title: "Nouveau" }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.openPanel());
    await act(async () => {
      await result.current.renameConversation("c1", "Nouveau");
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ai/conversations/c1",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ title: "Nouveau" }) }),
    );
    expect(toastFn.mock.calls[0][0]).toBe("conversationRenamed");
    fetchMock.mockClear();
    await act(async () => {
      toastFn.mock.calls[0][1].action.onClick();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ai/conversations/c1",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ title: "Ancien" }) }),
    );
  });
  it("deleteConversation de la courante bascule en nouvelle conversation, toast sans Annuler", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { id: "c1", title: "t", messages: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation("c1");
    });
    fetchMock.mockResolvedValue(jsonRes(200, { ok: true }));
    await act(async () => {
      await result.current.deleteConversation("c1");
    });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/ai/conversations/c1", { method: "DELETE" });
    expect(result.current.conversationId).toBeNull();
    expect(toastFn.mock.calls[0][0]).toBe("conversationDeleted");
    expect(toastFn.mock.calls[0][1].action).toBeUndefined();
  });
  it("echec reseau de la suppression : toast d'erreur generique, la courante reste", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { id: "c1", title: "t", messages: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation("c1");
    });
    fetchMock.mockRejectedValue(new Error("net"));
    await act(async () => {
      await result.current.deleteConversation("c1");
    });
    expect(toastFn.error).toHaveBeenCalledWith("errors.generic", { position: "top-center" });
    expect(toastFn).not.toHaveBeenCalled();
    expect(result.current.conversationId).toBe("c1");
  });
});

describe("renommage et suppression : resultat booleen", () => {
  it("rename rend true au succes, false sur echec HTTP ou reseau, avec toast d'erreur", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { id: "c1", title: "N" }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCinder(), { wrapper });
    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.renameConversation("c1", "N");
    });
    expect(ok).toBe(true);
    fetchMock.mockResolvedValue(jsonRes(500));
    await act(async () => {
      ok = await result.current.renameConversation("c1", "N");
    });
    expect(ok).toBe(false);
    fetchMock.mockRejectedValue(new Error("net"));
    await act(async () => {
      ok = await result.current.renameConversation("c1", "N");
    });
    expect(ok).toBe(false);
    expect(toastFn.error).toHaveBeenCalledTimes(2);
  });
  it("delete rend true au succes et sur 404, false sur echec", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCinder(), { wrapper });
    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.deleteConversation("c1");
    });
    expect(ok).toBe(true);
    fetchMock.mockResolvedValue(jsonRes(404));
    await act(async () => {
      ok = await result.current.deleteConversation("c1");
    });
    expect(ok).toBe(true);
    fetchMock.mockResolvedValue(jsonRes(500));
    await act(async () => {
      ok = await result.current.deleteConversation("c1");
    });
    expect(ok).toBe(false);
    fetchMock.mockRejectedValue(new Error("net"));
    await act(async () => {
      ok = await result.current.deleteConversation("c1");
    });
    expect(ok).toBe(false);
  });
  it("requestedConversationId : l'id demande reste connu apres un echec d'ouverture", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(500)));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation("c7");
    });
    expect(result.current.historyStatus).toBe("error");
    expect(result.current.requestedConversationId).toBe("c7");
  });
});

function deferred() {
  let resolve!: (v: unknown) => void;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

describe("historique, robustesse", () => {
  it("send est refuse pendant l'ouverture d'une conversation", async () => {
    const d = deferred();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(d.promise));
    const { result } = renderHook(() => useCinder(), { wrapper });
    let p!: Promise<boolean>;
    act(() => {
      p = result.current.openConversation("c1");
    });
    expect(result.current.historyStatus).toBe("loading");
    let refused: boolean | undefined;
    act(() => {
      refused = result.current.send("bonjour");
    });
    expect(refused).toBe(false);
    expect(chat.sendMessage).not.toHaveBeenCalled();
    await act(async () => {
      d.resolve(jsonRes(200, { id: "c1", title: "t", messages: [] }));
      await p;
    });
    act(() => result.current.send("bonjour"));
    expect(chat.sendMessage).toHaveBeenCalledWith({ text: "bonjour" });
  });
  it("un 404 a l'ouverture conserve le brouillon", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(404)));
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.setDraft("en cours"));
    await act(async () => {
      await result.current.openConversation("c1");
    });
    expect(result.current.draft).toBe("en cours");
    expect(result.current.conversationId).toBeNull();
  });
  it("reponse perimee ignoree : ouvrir B pendant que A charge affiche B", async () => {
    const a = deferred();
    const b = deferred();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => (url.endsWith("/a") ? a.promise : b.promise)),
    );
    const { result } = renderHook(() => useCinder(), { wrapper });
    let pa!: Promise<boolean>;
    let pb!: Promise<boolean>;
    act(() => {
      pa = result.current.openConversation("a");
      pb = result.current.openConversation("b");
    });
    await act(async () => {
      b.resolve(jsonRes(200, { id: "b", title: "B", messages: [msg("mb")] }));
      await pb;
    });
    await act(async () => {
      a.resolve(jsonRes(200, { id: "a", title: "A", messages: [msg("ma")] }));
      await pa;
    });
    expect(result.current.conversationId).toBe("b");
    expect(result.current.conversationTitle).toBe("B");
    expect(chat.setMessages).not.toHaveBeenCalledWith([msg("ma")]);
  });
  it("404 a la suppression : traite comme supprime", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(404)));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.deleteConversation("c9");
    });
    expect(toastFn.mock.calls[0][0]).toBe("conversationDeleted");
    expect(toastFn.error).not.toHaveBeenCalled();
  });
  it("la valeur du contexte est stable entre deux rendus sans changement", () => {
    const { result, rerender } = renderHook(() => useCinder(), { wrapper });
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
  it("la liste n'est pas chargee tant que le panneau est ferme, puis l'est a l'ouverture", () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    expect(swrKeys.list.at(-1)).toBeNull();
    act(() => result.current.openPanel());
    expect(swrKeys.list.at(-1)).toBe("/api/ai/conversations?q=");
  });
});

describe("panneau", () => {
  it("ferme au premier rendu puis lit le stockage", () => {
    mockStorage({ store: { "cinder:panel-open": "true" } });
    const seen: boolean[] = [];
    const { result } = renderHook(() => { const c = useCinder(); seen.push(c.panelOpen); return c; }, { wrapper });
    expect(seen[0]).toBe(false);
    expect(result.current.panelOpen).toBe(true);
  });
  it("mobile detecte apres le premier rendu : jamais ouvert", () => {
    mockStorage({ store: { "cinder:panel-open": "true" } });
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const seen: boolean[] = [];
    const { rerender } = renderHook(() => { const c = useCinder(); seen.push(c.panelOpen); return c; }, { wrapper });
    nav.mobile = true;
    rerender();
    expect(seen.every((v) => v === false)).toBe(true);
  });
  it("getItem qui leve donne ferme", () => {
    mockStorage({ getItem: () => { throw new Error("blocked"); } });
    const { result } = renderHook(() => useCinder(), { wrapper });
    expect(result.current.panelOpen).toBe(false);
  });
  it("setItem qui leve n'empeche pas l'ouverture", () => {
    mockStorage({ setItem: () => { throw new Error("blocked"); } });
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.openPanel());
    expect(result.current.panelOpen).toBe(true);
  });
  it("valeur corrompue donne ferme", () => {
    mockStorage({ store: { "cinder:panel-open": "{" } });
    const { result } = renderHook(() => useCinder(), { wrapper });
    expect(result.current.panelOpen).toBe(false);
  });
  it("mobile avec true memorise reste ferme", () => {
    nav.mobile = true;
    mockStorage({ store: { "cinder:panel-open": "true" } });
    const { result } = renderHook(() => useCinder(), { wrapper });
    expect(result.current.panelOpen).toBe(false);
  });
  it("togglePanel et closePanel memorisent", () => {
    const store: Record<string, string> = {};
    mockStorage({ store });
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.togglePanel());
    expect(result.current.panelOpen).toBe(true);
    expect(store["cinder:panel-open"]).toBe("true");
    act(() => result.current.closePanel());
    expect(result.current.panelOpen).toBe(false);
    expect(store["cinder:panel-open"]).toBe("false");
  });
});

describe("demande de focus", () => {
  it("0 au rechargement avec ouvert memorise, incremente par openPanel, togglePanel (ouverture) et collapse", () => {
    mockStorage({ store: { "cinder:panel-open": "true" } });
    const { result } = renderHook(() => useCinder(), { wrapper });
    expect(result.current.panelOpen).toBe(true);
    expect(result.current.focusRequest).toBe(0);
    act(() => result.current.closePanel());
    expect(result.current.focusRequest).toBe(0);
    act(() => result.current.openPanel());
    expect(result.current.focusRequest).toBe(1);
    act(() => result.current.closePanel());
    act(() => result.current.togglePanel());
    expect(result.current.focusRequest).toBe(2);
    act(() => result.current.collapse());
    expect(result.current.focusRequest).toBe(3);
  });
});

describe("messagerie", () => {
  it("l'ouverture du panneau demande la fermeture de la messagerie, pas la fermeture", () => {
    const onClose = vi.fn();
    window.addEventListener("loriax:close-chat-panel", onClose);
    const { result } = renderHook(() => useCinder(), { wrapper });
    expect(onClose).not.toHaveBeenCalled();
    act(() => result.current.openPanel());
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => result.current.closePanel());
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => result.current.togglePanel());
    expect(onClose).toHaveBeenCalledTimes(2);
    window.removeEventListener("loriax:close-chat-panel", onClose);
  });
});

describe("messagerie (sens inverse)", () => {
  it("se ferme sur loriax:close-cinder-panel sans redemander la fermeture de la messagerie", () => {
    const onClose = vi.fn();
    window.addEventListener("loriax:close-chat-panel", onClose);
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.openPanel());
    expect(result.current.panelOpen).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new CustomEvent("loriax:close-cinder-panel"));
    });
    expect(result.current.panelOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    window.removeEventListener("loriax:close-chat-panel", onClose);
  });
});

describe("expand et collapse", () => {
  it("expand retient la chaine de requete", () => {
    window.history.replaceState(null, "", "/fr/calendar?view=week");
    nav.pathname = "/calendar";
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.expand());
    nav.pathname = "/ai";
    act(() => result.current.collapse());
    expect(nav.push).toHaveBeenLastCalledWith("/calendar?view=week");
    window.history.replaceState(null, "", "/");
  });
  it("revient a la page d'origine", () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.expand());
    expect(nav.push).toHaveBeenLastCalledWith("/ai");
    nav.pathname = "/ai";
    act(() => result.current.collapse());
    expect(nav.push).toHaveBeenLastCalledWith("/bases/abc");
    expect(result.current.panelOpen).toBe(true);
  });
  it("collapse sans expand va a la racine", () => {
    nav.pathname = "/ai";
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.collapse());
    expect(nav.push).toHaveBeenLastCalledWith("/");
  });
});

const UUID = "0b6f7a52-3c1e-4d2a-9f3b-1a2b3c4d5e6f";

describe("expand avec conversation et arrivee sur /ai?c=", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("expand avec une conversation ouverte pousse /ai?c=<id>, sans conversation /ai", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(200, { id: UUID, title: "T", messages: [] })));
    const { result } = renderHook(() => useCinder(), { wrapper });
    act(() => result.current.expand());
    expect(nav.push).toHaveBeenLastCalledWith("/ai");
    await act(async () => {
      await result.current.openConversation(UUID);
    });
    act(() => result.current.expand());
    expect(nav.push).toHaveBeenLastCalledWith(`/ai?c=${UUID}`);
  });

  it("collapse conserve la conversation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(200, { id: UUID, title: "T", messages: [] })));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation(UUID);
    });
    act(() => result.current.expand());
    nav.pathname = "/ai";
    act(() => result.current.collapse());
    expect(result.current.conversationId).toBe(UUID);
    expect(nav.push).toHaveBeenLastCalledWith("/bases/abc");
  });

  it("arrivee sur /ai?c=<uuid> ouvre la conversation une seule fois", async () => {
    nav.pathname = "/ai";
    nav.search = `c=${UUID}`;
    const fetchMock = vi.fn().mockResolvedValue(jsonRes(200, { id: UUID, title: "T", messages: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    rerender();
    const calls = fetchMock.mock.calls.filter((c) => String(c[0]).includes(`/api/ai/conversations/${UUID}`));
    expect(calls).toHaveLength(1);
    expect(result.current.conversationId).toBe(UUID);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("c non-UUID : aucun appel reseau, toast, nettoyage de l'URL", async () => {
    nav.pathname = "/ai";
    nav.search = "c=zzz";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes("zzz"))).toHaveLength(0);
    expect(toastFn.error).toHaveBeenCalled();
    expect(nav.replace).toHaveBeenCalledWith("/ai");
    expect(result.current.conversationId).toBeNull();
  });

  it("c inconnu (404) : toast, etat nouvelle conversation, URL nettoyee", async () => {
    nav.pathname = "/ai";
    nav.search = `c=${UUID}`;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(404, { error: "Introuvable" })));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    expect(toastFn.error).toHaveBeenCalled();
    expect(result.current.conversationId).toBeNull();
    expect(nav.replace).toHaveBeenCalledWith("/ai");
  });

  it("changer de conversation sur /ai met l'URL a jour par replace", async () => {
    nav.pathname = "/ai";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(200, { id: UUID, title: "T", messages: [] })));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation(UUID);
    });
    expect(nav.replace).toHaveBeenLastCalledWith(`/ai?c=${UUID}`);
  });

  it("navigation client sur /ai : ?c=B ouvre B, retour a ?c=A rouvre A", async () => {
    const A = UUID;
    const B = "1c2d3e4f-0000-4000-8000-123456789abc";
    nav.pathname = "/ai";
    nav.search = `c=${A}`;
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      const id = String(url).split("/").pop();
      return jsonRes(200, { id, title: id, messages: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    expect(result.current.conversationId).toBe(A);
    nav.search = `c=${B}`;
    rerender();
    await act(async () => {});
    expect(result.current.conversationId).toBe(B);
    expect(nav.replace).not.toHaveBeenCalled();
    nav.search = `c=${A}`;
    rerender();
    await act(async () => {});
    expect(result.current.conversationId).toBe(A);
    const opened = fetchMock.mock.calls.filter((c) => String(c[0]).includes("/conversations/")).map((c) => String(c[0]).split("/").pop());
    expect(opened).toEqual([A, B, A]);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("c valide mais ouverture en erreur : l'URL est nettoyee (statut d'erreur non bloquant)", async () => {
    nav.pathname = "/ai";
    nav.search = `c=${UUID}`;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(500, {})));
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    expect(result.current.historyStatus).toBe("error");
    expect(nav.replace).toHaveBeenCalledWith("/ai");
  });

  it("expand avec A ouverte depuis une autre page : /ai?c=A, une seule navigation, aucun replace", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonRes(200, { id: UUID, title: "T", messages: [] })));
    const { result, rerender } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {
      await result.current.openConversation(UUID);
    });
    act(() => result.current.expand());
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(nav.push).toHaveBeenLastCalledWith(`/ai?c=${UUID}`);
    nav.pathname = "/ai";
    nav.search = `c=${UUID}`;
    rerender();
    await act(async () => {});
    expect(nav.replace).not.toHaveBeenCalled();
    expect(nav.push).toHaveBeenCalledTimes(1);
  });

  it("openConversation rend true au succes, false sur 404", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(jsonRes(200, { id: UUID, title: "T", messages: [] })).mockResolvedValueOnce(jsonRes(404, {})));
    const { result } = renderHook(() => useCinder(), { wrapper });
    let ok1: boolean | undefined;
    let ok2: boolean | undefined;
    await act(async () => {
      ok1 = await result.current.openConversation(UUID);
    });
    await act(async () => {
      ok2 = await result.current.openConversation(UUID);
    });
    expect(ok1).toBe(true);
    expect(ok2).toBe(false);
  });
});

describe("useCinderEnabled", () => {
  const cases: Array<[string, unknown, boolean]> = [
    ["desactive", { enabled: false }, false],
    ["IA non configuree", { enabled: true, aiConfigured: false }, false],
    ["chargement", undefined, false],
    ["actif", { enabled: true }, true],
  ];
  for (const [name, data, expected] of cases) {
    it(name, () => {
      swrData.value = data;
      const { result } = renderHook(() => useCinderEnabled());
      expect(result.current).toBe(expected);
    });
  }
});

it("rend les enfants", () => {
  const { getByText } = render(<CinderProvider><p>ok</p></CinderProvider>);
  expect(getByText("ok")).toBeTruthy();
});

describe("propositions en attente et raccourci", () => {
  const proposalsFetch = vi.fn();
  const proposalCalls = () => proposalsFetch.mock.calls.filter((c) => String(c[0]).startsWith("/api/ai/proposals?status=pending")).length;
  const press = (init: KeyboardEventInit) => {
    const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    act(() => {
      document.dispatchEvent(e);
    });
    return e;
  };
  beforeEach(() => {
    proposalsFetch.mockReset();
    proposalsFetch.mockResolvedValue({ ok: true, json: async () => ({ proposals: [{ id: "a" }, { id: "b" }] }) });
    vi.stubGlobal("fetch", proposalsFetch);
    swrData.value = { enabled: true };
  });
  afterEach(() => {
    swrData.value = undefined;
    document.body.innerHTML = "";
  });

  it("une lecture au montage, une a l'ouverture, une par fin de reponse et par erreur, une par evenement", async () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    expect(proposalCalls()).toBe(1);
    expect(result.current.pendingCount).toBe(2);
    await act(async () => {
      result.current.openPanel();
    });
    expect(proposalCalls()).toBe(2);
    await act(async () => {
      chat.chatOptions!.onFinish!();
    });
    expect(proposalCalls()).toBe(3);
    await act(async () => {
      chat.chatOptions!.onError!(new Error("x"));
    });
    expect(proposalCalls()).toBe(4);
    await act(async () => {
      window.dispatchEvent(new Event("cinder:proposals-changed"));
    });
    expect(proposalCalls()).toBe(5);
  });
  it("assistant desactive : aucune lecture des propositions", async () => {
    swrData.value = { enabled: false };
    renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    await act(async () => {
      window.dispatchEvent(new Event("cinder:proposals-changed"));
    });
    expect(proposalCalls()).toBe(0);
  });
  it("Ctrl+Maj+L bascule le panneau et empeche l'action par defaut", async () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    const e = press({ key: "L", ctrlKey: true, shiftKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(result.current.panelOpen).toBe(true);
    press({ key: "L", ctrlKey: true, shiftKey: true });
    expect(result.current.panelOpen).toBe(false);
  });
  it("Ctrl+L, Ctrl+Maj+K et Ctrl+K ne font rien", async () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    press({ key: "l", ctrlKey: true });
    press({ key: "K", ctrlKey: true, shiftKey: true });
    const k = press({ key: "k", ctrlKey: true });
    expect(k.defaultPrevented).toBe(false);
    expect(result.current.panelOpen).toBe(false);
  });
  it("focus dans un champ ou l'editeur : ignore ; dans la saisie de Cinder : accepte", async () => {
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    document.body.innerHTML = `<input id="i"><textarea data-cinder-input id="c"></textarea>`;
    document.getElementById("i")!.focus();
    press({ key: "L", ctrlKey: true, shiftKey: true });
    expect(result.current.panelOpen).toBe(false);
    document.getElementById("c")!.focus();
    press({ key: "L", ctrlKey: true, shiftKey: true });
    expect(result.current.panelOpen).toBe(true);
  });
  it("assistant desactive : sans effet", async () => {
    swrData.value = { enabled: false };
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    const e = press({ key: "L", ctrlKey: true, shiftKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(result.current.panelOpen).toBe(false);
  });
  it("sur /ai : ne bascule pas, amene le focus dans la saisie", async () => {
    nav.pathname = "/ai";
    const { result } = renderHook(() => useCinder(), { wrapper });
    await act(async () => {});
    document.body.innerHTML = `<textarea data-cinder-input id="c"></textarea>`;
    press({ key: "L", ctrlKey: true, shiftKey: true });
    expect(result.current.panelOpen).toBe(false);
    expect(document.activeElement?.id).toBe("c");
  });
});
