// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({
  enabled: true,
  pathname: "/bases/abc",
  mobile: false,
  api: {} as Record<string, unknown>,
}));
vi.mock("../cinder-provider", () => ({ useCinder: () => h.api }));
vi.mock("../use-cinder-enabled", () => ({ useCinderEnabled: () => h.enabled }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("@/i18n/routing", () => ({ usePathname: () => h.pathname }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.mobile }));
vi.mock("../cinder-history", () => ({
  CinderHistory: ({ onOpened }: { onOpened?: () => void }) => (
    <div data-testid="history">
      <button type="button" onClick={onOpened}>
        choisir
      </button>
    </div>
  ),
}));
vi.mock("../cinder-thread", () => ({ CinderThread: () => <div data-testid="thread" /> }));
vi.mock("../cinder-composer", () => ({
  CinderComposer: () => <textarea aria-label="composer" />,
}));

import { CinderPanel } from "../cinder-panel";
import { CinderButton } from "../cinder-button";

function setApi(over: Record<string, unknown> = {}) {
  h.api = {
    panelOpen: true,
    focusRequest: 1,
    closePanel: vi.fn(),
    expand: vi.fn(),
    newConversation: vi.fn(),
    togglePanel: vi.fn(),
    ...over,
  };
  return h.api as Record<string, ReturnType<typeof vi.fn>>;
}

beforeEach(() => {
  h.enabled = true;
  h.pathname = "/bases/abc";
  h.mobile = false;
  setApi();
});
afterEach(cleanup);

describe("CinderPanel", () => {
  it("ferme : ne rend rien", () => {
    setApi({ panelOpen: false });
    const { container } = render(<CinderPanel />);
    expect(container.innerHTML).toBe("");
  });
  it("desactive : ne rend rien", () => {
    h.enabled = false;
    const { container } = render(<CinderPanel />);
    expect(container.innerHTML).toBe("");
  });
  it("ouvert : region nommee et trois boutons avec aria-label", () => {
    render(<CinderPanel />);
    expect(screen.getByRole("complementary", { name: "panelLabel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "newConversation" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "expand" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "close" })).toBeTruthy();
    expect(screen.getByTestId("thread")).toBeTruthy();
  });
  it("focus dans la saisie a l'ouverture", () => {
    render(<CinderPanel />);
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });
  it("sans demande de focus (rechargement avec etat ouvert), ne vole pas le focus", () => {
    setApi({ focusRequest: 0 });
    render(
      <>
        <input aria-label="page" />
        <CinderPanel />
      </>,
    );
    screen.getByLabelText("page").focus();
    expect(document.activeElement).toBe(screen.getByLabelText("page"));
  });
  it("une demande de focus posterieure prend le focus une seule fois", () => {
    setApi({ focusRequest: 0 });
    const { rerender } = render(
      <>
        <input aria-label="page" />
        <CinderPanel />
      </>,
    );
    screen.getByLabelText("page").focus();
    setApi({ focusRequest: 1 });
    rerender(
      <>
        <input aria-label="page" />
        <CinderPanel />
      </>,
    );
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "composer" }));
    screen.getByLabelText("page").focus();
    rerender(
      <>
        <input aria-label="page" />
        <CinderPanel />
      </>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText("page"));
  });
  it("mobile : Fermer rend le focus a l'element qui precedait l'ouverture (le bouton chouette est dans le tiroir ferme)", () => {
    h.mobile = true;
    setApi({ focusRequest: 0 });
    const { rerender } = render(
      <>
        <button aria-label="opener" />
        <CinderButton />
        <CinderPanel />
      </>,
    );
    const opener = screen.getByLabelText("opener");
    opener.focus();
    setApi({ focusRequest: 1 });
    rerender(
      <>
        <button aria-label="opener" />
        <CinderButton />
        <CinderPanel />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(document.activeElement).toBe(opener);
  });
  it("Echap dans la saisie ferme et refocalise le bouton d'ouverture", () => {
    const api = setApi();
    render(
      <>
        <CinderButton />
        <CinderPanel />
      </>,
    );
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(api.closePanel).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "buttonClose" }));
  });
  it("Echap dans un autre champ de la page ne ferme pas", () => {
    const api = setApi();
    render(
      <>
        <input aria-label="ailleurs" />
        <CinderPanel />
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText("ailleurs"), { key: "Escape" });
    expect(api.closePanel).not.toHaveBeenCalled();
  });
  it("masque sur /ai meme ouvert", () => {
    h.pathname = "/ai";
    const { container } = render(<CinderPanel />);
    expect(container.innerHTML).toBe("");
  });
  it("Agrandir appelle expand, Nouvelle conversation appelle newConversation", () => {
    const api = setApi();
    render(<CinderPanel />);
    fireEvent.click(screen.getByRole("button", { name: "expand" }));
    fireEvent.click(screen.getByRole("button", { name: "newConversation" }));
    expect(api.expand).toHaveBeenCalledTimes(1);
    expect(api.newConversation).toHaveBeenCalledTimes(1);
  });
  it("Fermer appelle closePanel", () => {
    const api = setApi();
    render(<CinderPanel />);
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(api.closePanel).toHaveBeenCalledTimes(1);
  });
  it("mobile : dialog modal plein ecran", () => {
    h.mobile = true;
    render(<CinderPanel />);
    const d = screen.getByRole("dialog", { name: "panelLabel" });
    expect(d.getAttribute("aria-modal")).toBe("true");
    expect(screen.queryByRole("complementary")).toBeNull();
  });
  it("mobile : Tab depuis le dernier element revient au premier, Maj+Tab inverse", () => {
    h.mobile = true;
    render(<CinderPanel />);
    const first = screen.getByRole("button", { name: "newConversation" });
    const last = screen.getByRole("textbox");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
  it("Fermer rend le focus au bouton d'ouverture, sans erreur s'il est absent", () => {
    const api = setApi();
    const { unmount } = render(
      <>
        <CinderButton />
        <CinderPanel />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(api.closePanel).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "buttonClose" }));
    unmount();
    render(<CinderPanel />);
    expect(() => fireEvent.click(screen.getByRole("button", { name: "close" }))).not.toThrow();
  });
  it("Echap pendant une composition IME ne ferme pas", () => {
    const api = setApi();
    render(<CinderPanel />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape", isComposing: true });
    expect(api.closePanel).not.toHaveBeenCalled();
  });
  it("l'indication de fermeture vient d'une cle traduite", () => {
    render(<CinderPanel />);
    fireEvent.focus(screen.getByRole("button", { name: "close" }).parentElement as HTMLElement);
    expect(screen.getAllByText("close (escapeKey)").length).toBeGreaterThan(0);
  });
  it("Historique bascule la vue a la place du fil et de la saisie, puis revient", () => {
    render(<CinderPanel />);
    const btn = screen.getByRole("button", { name: "historyShow" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(btn);
    expect(screen.getByTestId("history")).toBeTruthy();
    expect(screen.queryByTestId("thread")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    const back = screen.getByRole("button", { name: "historyBack" });
    expect(back.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(back);
    expect(screen.getByTestId("thread")).toBeTruthy();
    expect(screen.queryByTestId("history")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });
  it("choisir une conversation referme la vue et rend le focus a la saisie", () => {
    render(<CinderPanel />);
    fireEvent.click(screen.getByRole("button", { name: "historyShow" }));
    fireEvent.click(screen.getByText("choisir"));
    expect(screen.queryByTestId("history")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });
  it("Nouvelle conversation depuis l'historique revient au fil", () => {
    const api = setApi();
    render(<CinderPanel />);
    fireEvent.click(screen.getByRole("button", { name: "historyShow" }));
    fireEvent.click(screen.getByRole("button", { name: "newConversation" }));
    expect(api.newConversation).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("thread")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });
  it("le sous-titre affiche le titre de la conversation ou Nouvelle conversation", () => {
    setApi({ conversationTitle: "Budget 2027" });
    const { unmount } = render(<CinderPanel />);
    expect(screen.getByText("Budget 2027")).toBeTruthy();
    unmount();
    setApi({ conversationTitle: null });
    render(<CinderPanel />);
    expect(screen.getAllByText("newConversation").length).toBeGreaterThan(0);
  });
  it("mobile : le piege de focus couvre la vue historique", () => {
    h.mobile = true;
    render(<CinderPanel />);
    fireEvent.click(screen.getByRole("button", { name: "historyShow" }));
    const last = screen.getByText("choisir");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "newConversation" }));
  });
  it("la vue Historique ne survit pas a la fermeture : reouverture sur la conversation", () => {
    const { rerender } = render(<CinderPanel />);
    fireEvent.click(screen.getByRole("button", { name: "historyShow" }));
    expect(screen.getByTestId("history")).toBeTruthy();
    setApi({ panelOpen: false });
    rerender(<CinderPanel />);
    setApi({ panelOpen: true });
    rerender(<CinderPanel />);
    expect(screen.queryByTestId("history")).toBeNull();
    expect(screen.getByTestId("thread")).toBeTruthy();
  });
  it("la vue Historique ne survit pas a un passage par /ai (collapse)", () => {
    const { rerender } = render(<CinderPanel />);
    fireEvent.click(screen.getByRole("button", { name: "historyShow" }));
    h.pathname = "/ai";
    rerender(<CinderPanel />);
    h.pathname = "/bases/abc";
    rerender(<CinderPanel />);
    expect(screen.queryByTestId("history")).toBeNull();
    expect(screen.getByTestId("thread")).toBeTruthy();
  });
});
