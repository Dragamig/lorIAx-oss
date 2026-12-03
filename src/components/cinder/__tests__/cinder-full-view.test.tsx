// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({ api: {} as Record<string, unknown>, enabled: false, mobile: false }));
vi.mock("../cinder-provider", () => ({ useCinder: () => h.api }));
vi.mock("../use-cinder-enabled", () => ({ useCinderEnabled: () => h.enabled }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.mobile }));
vi.mock("../cinder-history", () => ({
  CinderHistory: ({ context, onOpened }: { context: string; onOpened?: () => void }) => (
    <div data-testid="history" data-context={context}>
      <button type="button" onClick={onOpened}>
        choisir
      </button>
    </div>
  ),
}));
vi.mock("@/i18n/routing", () => ({ usePathname: () => "/ai" }));
vi.mock("@/components/ai/proposal-card", () => ({
  ProposalCard: ({ proposalId }: { proposalId: string }) => <div>carte {proposalId}</div>,
}));
vi.mock("@/components/ai/pending-proposals-banner", () => ({
  PendingProposalsBanner: ({ hiddenIds }: { hiddenIds?: string[] }) => <div>bandeau masque {(hiddenIds ?? []).join(",")}</div>,
}));

import { CinderFullView } from "../cinder-full-view";

Element.prototype.scrollIntoView = vi.fn();

const MESSAGES = [
  { id: "1", role: "user", parts: [{ type: "text", text: "**brut**" }] },
  { id: "2", role: "assistant", parts: [{ type: "text", text: "**gras**\n\n- a\n- b" }] },
  {
    id: "3",
    role: "assistant",
    parts: [
      { type: "tool-query_rows", state: "output-available", input: {}, output: { rows: [] } },
      { type: "tool-propose_merge_duplicates", state: "output-available", input: {}, output: { proposalId: "p-1" } },
      { type: "tool-propose_delete_rows", state: "output-available", input: {}, output: { error: "refus" } },
    ],
  },
];

function setApi(over: Record<string, unknown> = {}) {
  h.api = {
    messages: MESSAGES,
    status: "ready",
    error: undefined,
    isBusy: false,
    interruptedId: null,
    draft: "",
    setDraft: vi.fn(),
    send: vi.fn(),
    stop: vi.fn(),
    regenerate: vi.fn(),
    newConversation: vi.fn(),
    collapse: vi.fn(),
    ...over,
  };
  return h.api as Record<string, ReturnType<typeof vi.fn>>;
}

beforeEach(() => {
  h.enabled = true;
  h.mobile = false;
  setApi();
});
afterEach(cleanup);

const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;

describe("CinderFullView", () => {
  it("place le focus dans la saisie au montage", () => {
    render(<CinderFullView />);
    expect(document.activeElement).toBe(box());
  });

  it("reprend le focus du lien de menu cliqué", () => {
    const link = document.createElement("a");
    link.href = "/ai";
    document.body.appendChild(link);
    link.focus();
    render(<CinderFullView />);
    expect(document.activeElement).toBe(box());
    link.remove();
  });

  it("ne vole pas le focus d'une saisie deja active", () => {
    const other = document.createElement("input");
    document.body.appendChild(other);
    other.focus();
    render(<CinderFullView />);
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("rend le markdown de l'assistant et laisse le texte utilisateur brut", () => {
    const { container } = render(<CinderFullView />);
    expect(container.querySelector("strong")?.textContent).toBe("gras");
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.textContent).toContain("**brut**");
  });

  it("rend une part propose_* en carte et les autres outils en ligne repliable", () => {
    render(<CinderFullView />);
    expect(screen.getByText("carte p-1")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^query_rows, toolStatus\.done/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^propose_delete_rows, toolStatus\.done/ })).toBeTruthy();
    expect(screen.getAllByText(/^carte /)).toHaveLength(1);
  });

  it("transmet au bandeau les propositions deja rendues en carte", () => {
    render(<CinderFullView />);
    expect(screen.getByText("bandeau masque p-1")).toBeTruthy();
  });

  it("Rendre au panneau appelle collapse", () => {
    const api = setApi();
    render(<CinderFullView />);
    fireEvent.click(screen.getByRole("button", { name: "pageBack" }));
    expect(api.collapse).toHaveBeenCalledTimes(1);
  });

  it("Nouvelle conversation appelle newConversation", () => {
    const api = setApi();
    render(<CinderFullView />);
    fireEvent.click(screen.getByRole("button", { name: "newConversation" }));
    expect(api.newConversation).toHaveBeenCalledTimes(1);
  });

  it("rend et envoie meme si l'assistant est desactive (enabled faux)", () => {
    h.enabled = false;
    const api = setApi({ messages: [], draft: "Salut" });
    render(<CinderFullView />);
    const ev = createEvent.keyDown(box(), { key: "Enter" });
    fireEvent(box(), ev);
    expect(api.send).toHaveBeenCalledWith("Salut");
  });

  it("affiche le brouillon et la conversation du provider tels quels", () => {
    setApi({ messages: [], draft: "brouillon en cours" });
    render(<CinderFullView />);
    expect(box().value).toBe("brouillon en cours");
  });

  it("les boutons d'en-tete portent info-bulle accessible et nom", () => {
    render(<CinderFullView />);
    for (const name of ["pageBack", "newConversation"]) {
      expect(screen.getByRole("button", { name }).getAttribute("aria-label")).toBe(name);
    }
  });

  it("bureau : colonne d'historique permanente a gauche, sans bouton Historique", () => {
    render(<CinderFullView />);
    const aside = screen.getByRole("complementary", { name: "historyAside" });
    expect(aside.querySelector('[data-context="full"]')).toBeTruthy();
    expect(screen.queryByRole("button", { name: "historyShow" })).toBeNull();
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.getByText(/^bandeau masque/)).toBeTruthy();
  });

  it("mobile : l'historique est une vue derriere un bouton, qui revient au fil au choix", () => {
    h.mobile = true;
    render(<CinderFullView />);
    expect(screen.queryByTestId("history")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "historyShow" }));
    expect(screen.getByTestId("history")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByText("choisir"));
    expect(screen.queryByTestId("history")).toBeNull();
    expect(document.activeElement).toBe(box());
  });

  it("mobile vers bureau : la vue historique est reinitialisee, pas de focus force", () => {
    h.mobile = true;
    const { rerender } = render(<CinderFullView />);
    fireEvent.click(screen.getByRole("button", { name: "historyShow" }));
    h.mobile = false;
    rerender(<CinderFullView />);
    expect(screen.getByRole("textbox")).toBeTruthy();
    h.mobile = true;
    rerender(<CinderFullView />);
    expect(screen.queryByTestId("history")).toBeNull();
    expect(screen.getByRole("button", { name: "historyShow" })).toBeTruthy();
  });
});
