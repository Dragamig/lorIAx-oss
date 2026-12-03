// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CinderApi } from "../cinder-provider";
import { CinderHttpError } from "../cinder-error";

const cinder = vi.hoisted(() => ({ api: {} as Record<string, unknown> }));
const slots = vi.hoisted(() => ({ helpBugReport: false }));
const toastError = vi.hoisted(() => vi.fn());

vi.mock("../cinder-provider", () => ({ useCinder: () => cinder.api }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));
vi.mock("@/lib/modules/hooks.client", () => ({ getClientSlots: () => slots }));
vi.mock("@/components/ai/markdown-content", () => ({ MarkdownContent: ({ text }: { text: string }) => <div data-testid="md">{text}</div> }));
vi.mock("@/components/ai/proposal-card", () => ({ ProposalCard: ({ proposalId }: { proposalId: string }) => <div data-testid="proposal">{proposalId}</div> }));
vi.mock("@/components/ai/creation-card", () => ({ CreationCard: ({ proposalId }: { proposalId: string }) => <div data-testid="creation">{proposalId}</div> }));
vi.mock("@/components/ai/tool-call-line", async (orig) => ({
  ...(await orig<typeof import("@/components/ai/tool-call-line")>()),
  ToolCallLine: () => <div data-testid="toolline" />,
}));

import { CinderThread } from "../cinder-thread";
import { HISTORY_MAX_TOKENS } from "@/lib/ai/cinder/history/limits";

function setApi(over: Partial<CinderApi> = {}) {
  cinder.api = {
    messages: [],
    status: "ready",
    error: undefined,
    isBusy: false,
    interruptedId: null,
    draft: "",
    setDraft: vi.fn(),
    send: vi.fn(),
    stop: vi.fn(),
    regenerate: vi.fn(),
    ...over,
  };
  return cinder.api as unknown as CinderApi & { send: ReturnType<typeof vi.fn>; regenerate: ReturnType<typeof vi.fn> };
}
const asst = (parts: unknown[], id = "a1") => ({ id, role: "assistant", parts });

beforeEach(() => {
  slots.helpBugReport = false;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  toastError.mockReset();
});

describe("CinderThread chargement et erreur de conversation", () => {
  it("loading : zone status etiquetee, pas de suggestions", () => {
    setApi({ historyStatus: "loading" } as Partial<CinderApi>);
    render(<CinderThread />);
    expect(screen.getByRole("status", { name: "conversationLoading" })).toBeTruthy();
    expect(screen.queryByText("emptyTitle")).toBeNull();
  });
  it("error : alerte et Reessayer rappelle openConversation avec l'id demande", () => {
    const openConversation = vi.fn().mockResolvedValue(true);
    setApi({ historyStatus: "error", requestedConversationId: "c7", openConversation } as unknown as Partial<CinderApi>);
    render(<CinderThread />);
    expect(screen.getByRole("alert").textContent).toContain("conversationLoadError");
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(openConversation).toHaveBeenCalledWith("c7");
  });
  it("ready : ni chargement ni alerte", () => {
    setApi({ historyStatus: "ready" } as Partial<CinderApi>);
    render(<CinderThread />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status", { name: "conversationLoading" })).toBeNull();
  });
});

describe("CinderThread vide", () => {
  it("affiche la chouette, le titre et 3 suggestions", () => {
    setApi();
    const { container } = render(<CinderThread />);
    expect(container.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(screen.getByText("emptyTitle")).toBeTruthy();
    expect(screen.getByText("suggestions.share")).toBeTruthy();
    expect(screen.getByText("suggestions.createBase")).toBeTruthy();
    expect(screen.getByText("suggestions.summarize")).toBeTruthy();
    expect(screen.queryByText("suggestions.bug")).toBeNull();
  });
  it("ajoute la suggestion bug avec helpBugReport", () => {
    slots.helpBugReport = true;
    setApi();
    render(<CinderThread />);
    expect(screen.getByText("suggestions.bug")).toBeTruthy();
  });
  it("chaque suggestion porte une info-bulle", () => {
    setApi();
    render(<CinderThread />);
    const tips = screen.getAllByRole("tooltip", { hidden: true }).map((n) => n.textContent);
    expect(tips.filter((x) => x === "suggestionHint")).toHaveLength(3);
  });
  it("une suggestion envoie son texte", () => {
    const api = setApi();
    render(<CinderThread />);
    fireEvent.click(screen.getByText("suggestions.share"));
    expect(api.send).toHaveBeenCalledWith("suggestions.share");
  });
});

describe("CinderThread messages", () => {
  it("rend le message utilisateur et la reponse markdown", () => {
    setApi({
      messages: [
        { id: "u1", role: "user", parts: [{ type: "text", text: "Bonjour" }] },
        asst([{ type: "text", text: "Salut" }, { type: "text", text: "Suite" }]),
      ] as never,
    });
    render(<CinderThread />);
    expect(screen.getByText("Bonjour")).toBeTruthy();
    expect(screen.getByTestId("md").textContent).toBe("Salut\n\nSuite");
    expect(screen.getByRole("log").getAttribute("aria-label")).toBe("fullLabel");
  });
  it("proposition de fusion donne ProposalCard", () => {
    setApi({ messages: [asst([{ type: "tool-propose_merge_duplicates", state: "output-available", output: { proposalId: "p1" } }])] as never });
    render(<CinderThread />);
    expect(screen.getByTestId("proposal").textContent).toBe("p1");
  });
  it("proposition de creation donne CreationCard", () => {
    setApi({ messages: [asst([{ type: "tool-propose_create_table", state: "output-available", output: { proposalId: "p2" } }])] as never });
    render(<CinderThread />);
    expect(screen.getByTestId("creation").textContent).toBe("p2");
  });
  it("report_bug ok donne la carte bug avec lien https", () => {
    slots.helpBugReport = true;
    setApi({ messages: [asst([{ type: "tool-report_bug", state: "output-available", output: { ok: true, number: 482, url: "https://github.com/x/y/issues/482" } }])] as never });
    render(<CinderThread />);
    expect(screen.getByText("bug.sent")).toBeTruthy();
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("https://github.com/x/y/issues/482");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
  it("report_bug avec url javascript: sans lien", () => {
    slots.helpBugReport = true;
    setApi({ messages: [asst([{ type: "tool-report_bug", state: "output-available", output: { ok: true, number: 482, url: "javascript:alert(1)" } }])] as never });
    render(<CinderThread />);
    expect(screen.getByText("bug.sent")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("report_bug ok false donne ToolCallLine", () => {
    slots.helpBugReport = true;
    setApi({ messages: [asst([{ type: "tool-report_bug", state: "output-available", output: { ok: false } }])] as never });
    render(<CinderThread />);
    expect(screen.getAllByTestId("toolline")).toHaveLength(1);
  });
  it("outil inconnu : ligne neutre toolUnavailable, sans ToolCallLine ni alerte", () => {
    setApi({ messages: [asst([{ type: "tool-mystery", state: "output-available", output: {} }])] as never });
    render(<CinderThread />);
    expect(screen.getByText("toolUnavailable")).toBeTruthy();
    expect(screen.queryByTestId("toolline")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("report_bug sans l'emplacement communautaire : toolUnavailable", () => {
    slots.helpBugReport = false;
    setApi({ messages: [asst([{ type: "tool-report_bug", state: "output-available", output: { ok: true, number: 1, url: "https://x.y/1" } }])] as never });
    render(<CinderThread />);
    expect(screen.getByText("toolUnavailable")).toBeTruthy();
    expect(screen.queryByText("bug.sent")).toBeNull();
  });
  it("partie not_executed : ToolCallLine neutre (pas d'alerte)", () => {
    setApi({ messages: [asst([{ type: "tool-query_rows", state: "output-error", errorText: "not_executed" }])] as never });
    render(<CinderThread />);
    expect(screen.getByTestId("toolline")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("carte propose_update_rows rechargee monte ProposalCard avec l'id stocke", () => {
    setApi({ messages: [asst([{ type: "tool-propose_update_rows", state: "output-available", output: { proposalId: "stored-1" } }])] as never });
    render(<CinderThread />);
    expect(screen.getByTestId("proposal").textContent).toBe("stored-1");
  });
});

describe("CinderThread etats", () => {
  it("submitted affiche les points de frappe", () => {
    setApi({ status: "submitted", isBusy: true, messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "Q" }] }] as never });
    render(<CinderThread />);
    expect(screen.getByLabelText("thinking")).toBeTruthy();
  });
  it("interrompu affiche la ligne et regenerer", () => {
    const api = setApi({ interruptedId: "a1", messages: [asst([{ type: "text", text: "Part" }])] as never });
    render(<CinderThread />);
    expect(screen.getByText("interrupted")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "regenerate" }));
    expect(api.regenerate).toHaveBeenCalled();
  });
  it("erreur HTTP 429 affiche errors.quota et reessayer, sans toast dans le fil", () => {
    const api = setApi({ status: "error", error: new CinderHttpError(429), messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "Q" }] }] as never });
    render(<CinderThread />);
    expect(screen.getByRole("alert").textContent).toContain("errors.quota");
    expect(toastError).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(api.regenerate).toHaveBeenCalled();
  });
  it("erreur HTTP 503 affiche notConfigured", () => {
    setApi({ status: "error", error: new CinderHttpError(503) });
    render(<CinderThread />);
    expect(screen.getByRole("alert").textContent).toContain("errors.notConfigured");
  });
  it("erreur HTTP 401 affiche errors.session", () => {
    setApi({ status: "error", error: new CinderHttpError(401) });
    render(<CinderThread />);
    expect(screen.getByRole("alert").textContent).toContain("errors.session");
  });
  it("erreur HTTP 500 dont le texte parle de 429 reste generique", () => {
    setApi({ status: "error", error: new CinderHttpError(500) });
    render(<CinderThread />);
    expect(screen.getByRole("alert").textContent).toContain("errors.generic");
  });
  it("coupure reseau (TypeError) affiche generic", () => {
    setApi({ status: "error", error: new TypeError("Failed to fetch") });
    render(<CinderThread />);
    expect(screen.getByRole("alert").textContent).toContain("errors.generic");
  });
  it("un message brut du serveur ne decide rien et n'est jamais affiche", () => {
    setApi({ status: "error", error: new Error("Trop de requêtes. Réessayez dans quelques instants. 429 quota <html>") });
    render(<CinderThread />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("errors.generic");
    expect(alert.textContent).not.toContain("html");
  });
  it("remonter le fil avec une erreur ne rejoue aucun toast", () => {
    setApi({ status: "error", error: new CinderHttpError(429) });
    const first = render(<CinderThread />);
    first.unmount();
    render(<CinderThread />);
    expect(toastError).not.toHaveBeenCalled();
  });
  it("le log est aria-live off, la seule zone polite annonce liveStatus", () => {
    setApi({ status: "streaming", isBusy: true, messages: [asst([{ type: "text", text: "SECRET streamé" }])] as never });
    const { container } = render(<CinderThread />);
    expect(screen.getByRole("log").getAttribute("aria-live")).toBe("off");
    const polite = container.querySelectorAll('[aria-live="polite"]');
    expect(polite).toHaveLength(1);
    expect(polite[0].textContent).toBe("liveStatus.writing");
  });
  it("annonce liveStatus.done quand pret apres une reponse", () => {
    setApi({ status: "ready", messages: [asst([{ type: "text", text: "Fin" }])] as never });
    const { container } = render(<CinderThread />);
    expect(container.querySelector('[aria-live="polite"]')!.textContent).toBe("liveStatus.done");
  });
  it("pas de bulle vide pour un message sans texte ni outil", () => {
    setApi({ messages: [asst([{ type: "step-start" }, { type: "reasoning", text: "x" }])] as never });
    render(<CinderThread />);
    expect(screen.queryByTestId("md")).toBeNull();
  });
  it("la bulle utilisateur coupe les mots longs", () => {
    setApi({ messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "Bonjour" }] }] as never });
    render(<CinderThread />);
    expect(screen.getByText("Bonjour").className).toContain("break-words");
  });
});

describe("CinderThread statuts enregistres", () => {
  const user = (id: string, text: string) => ({ id, role: "user", parts: [{ type: "text", text }] });
  const withStatus = (status: string, id = "a1") => ({ id, role: "assistant", metadata: { status }, parts: [{ type: "text", text: "R" }] });

  it("reponse interrupted enregistree : libelle et Regenerer appelle regenerate", () => {
    const api = setApi({ messages: [user("u1", "Q"), withStatus("interrupted")] as never });
    render(<CinderThread />);
    expect(screen.getByText("interrupted")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "regenerate" }));
    expect(api.regenerate).toHaveBeenCalled();
  });
  it("reponse error enregistree : erreur generique et Reessayer", () => {
    const api = setApi({ messages: [user("u1", "Q"), withStatus("error")] as never });
    render(<CinderThread />);
    expect(screen.getByText("errors.generic")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(api.regenerate).toHaveBeenCalled();
  });
  it("reponse complete : aucun statut", () => {
    setApi({ messages: [user("u1", "Q"), withStatus("complete")] as never });
    render(<CinderThread />);
    expect(screen.queryByText("interrupted")).toBeNull();
    expect(screen.queryByText("errors.generic")).toBeNull();
  });
  it("pas de bouton sur une reponse interrompue qui n'est pas la derniere", () => {
    setApi({ messages: [user("u1", "Q"), withStatus("interrupted", "a1"), user("u2", "Q2"), withStatus("complete", "a2")] as never });
    render(<CinderThread />);
    expect(screen.queryByRole("button", { name: "regenerate" })).toBeNull();
  });
  it("coupure de contexte avant le message d'indice firstKeptIndex, role separator", () => {
    const big = "x".repeat(120000);
    setApi({
      messages: [user("u1", big), withStatus("complete", "a1"), user("u2", "Q2"), withStatus("complete", "a2")] as never,
    });
    render(<CinderThread />);
    const sep = screen.getByRole("separator");
    expect(sep.textContent).toContain("contextCutoff");
    const log = screen.getByRole("log");
    const before = Array.from(log.querySelectorAll("[data-message-id]")).map((n) => n.getAttribute("data-message-id"));
    const idx = Array.from(log.children).indexOf(sep);
    expect(log.children[idx + 1].getAttribute("data-message-id")).toBe("u2");
    expect(before).toContain("u1");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toastError).not.toHaveBeenCalled();
  });
  it("reponse interrupted vide : libelle et Regenerer", () => {
    const api = setApi({ messages: [user("u1", "Q"), { id: "a1", role: "assistant", metadata: { status: "interrupted" }, parts: [] }] as never });
    render(<CinderThread />);
    expect(screen.getByText("interrupted")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "regenerate" }));
    expect(api.regenerate).toHaveBeenCalled();
  });
  it("reponse error vide : message generique et Reessayer", () => {
    const api = setApi({ messages: [user("u1", "Q"), { id: "a1", role: "assistant", metadata: { status: "error" }, parts: [{ type: "step-start" }] }] as never });
    render(<CinderThread />);
    expect(screen.getByText("errors.generic")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(api.regenerate).toHaveBeenCalled();
  });
  it("message vide sans statut : rien", () => {
    setApi({ messages: [user("u1", "Q"), asst([{ type: "step-start" }])] as never });
    const { container } = render(<CinderThread />);
    expect(container.querySelector("[data-message-id='a1']")).toBeNull();
  });
  it("separateur affiche quand le message a firstKeptIndex est vide", () => {
    const big = "x".repeat(HISTORY_MAX_TOKENS * 4 + 400);
    setApi({
      messages: [user("u1", big), withStatus("complete", "a1"), { id: "e1", role: "user", parts: [] }, user("u2", "Q2"), withStatus("complete", "a2")] as never,
    });
    render(<CinderThread />);
    expect(screen.getByRole("separator")).toBeTruthy();
  });
  it("meme borne que le serveur : juste sous HISTORY_MAX_TOKENS pas de coupure, juste au dessus coupure", () => {
    const under = "x".repeat(HISTORY_MAX_TOKENS * 4 - 8);
    setApi({ messages: [user("u1", under), user("u2", "ab")] as never });
    render(<CinderThread />);
    expect(screen.queryByRole("separator")).toBeNull();
    cleanup();
    const over = "x".repeat(HISTORY_MAX_TOKENS * 4 + 8);
    setApi({ messages: [user("u1", over), withStatus("complete", "a1"), user("u2", "ab")] as never });
    render(<CinderThread />);
    expect(screen.getByRole("separator")).toBeTruthy();
  });
  it("pas de coupure pour un fil court", () => {
    setApi({ messages: [user("u1", "Q"), withStatus("complete")] as never });
    render(<CinderThread />);
    expect(screen.queryByRole("separator")).toBeNull();
  });
});

describe("CinderThread : pas d'espace superflu sous le fil", () => {
  it("aucun élément vide en fin de fil (il ajouterait un écart de gap au-dessus du champ de saisie)", () => {
    setApi({ historyStatus: "ready", messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "Bonjour" }] }] } as unknown as Partial<CinderApi>);
    render(<CinderThread />);
    const log = screen.getByRole("log");
    const last = log.lastElementChild as HTMLElement;
    expect(last.textContent?.trim() || last.children.length).toBeTruthy();
  });
  it("le fil vide ne réserve pas d'élément vide non plus", () => {
    setApi({ historyStatus: "ready" } as Partial<CinderApi>);
    render(<CinderThread />);
    const log = screen.getByRole("log");
    expect([...log.children].filter((c) => !c.textContent?.trim() && c.children.length === 0 && !c.className.includes("sr-only"))).toHaveLength(0);
  });
});
