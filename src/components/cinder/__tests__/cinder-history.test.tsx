// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const h = vi.hoisted(() => ({ api: {} as Record<string, unknown> }));
vi.mock("../cinder-provider", () => ({ useCinder: () => h.api }));
vi.mock("next-intl", () => ({
  useTranslations: (ns: string) => (k: string, v?: { title?: string; count?: number }) => {
    const key = ns === "cinder.history" ? `history.${k}` : k;
    if (v?.count !== undefined) return `${key}:${v.count}`;
    return v?.title ? `${key}:${v.title}` : key;
  },
  useLocale: () => "fr",
}));

import { CinderHistory } from "../cinder-history";

const NOW = new Date().toISOString();
const CONVS = [
  { id: "c1", title: "Premiere", lastMessageAt: NOW },
  { id: "c2", title: "Seconde", lastMessageAt: NOW },
];

function setApi(over: Record<string, unknown> = {}) {
  h.api = {
    conversations: CONVS,
    conversationsLoading: false,
    conversationsError: false,
    conversationId: "c2",
    query: "",
    setQuery: vi.fn(),
    newConversation: vi.fn(),
    openConversation: vi.fn().mockResolvedValue(true),
    renameConversation: vi.fn().mockResolvedValue(true),
    deleteConversation: vi.fn().mockResolvedValue(true),
    reloadConversations: vi.fn(),
    ...over,
  };
  return h.api as Record<string, ReturnType<typeof vi.fn>>;
}

beforeEach(() => setApi());
afterEach(cleanup);

describe("CinderHistory", () => {
  it("liste : lignes listitem, courante repérée par aria-current", () => {
    render(<CinderHistory context="panel" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "history.open:Seconde" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("button", { name: "history.open:Premiere" }).getAttribute("aria-current")).toBeNull();
  });

  it("chargement : 7 squelettes et aria-busy", () => {
    setApi({ conversations: [], conversationsLoading: true });
    const { container } = render(<CinderHistory context="full" />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(container.querySelectorAll("[data-skeleton]")).toHaveLength(7);
  });

  it("erreur : message et Réessayer recharge", () => {
    const api = setApi({ conversations: [], conversationsError: true });
    render(<CinderHistory context="panel" />);
    expect(screen.getByText("history.unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(api.reloadConversations).toHaveBeenCalled();
  });

  it("vide : message et Nouvelle conversation", () => {
    const api = setApi({ conversations: [] });
    render(<CinderHistory context="panel" />);
    expect(screen.getByText("history.empty")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "newConversation" }).at(-1)!);
    expect(api.newConversation).toHaveBeenCalled();
  });

  it("aucun résultat : message et Effacer la recherche vide la requête", () => {
    const api = setApi({ conversations: [], query: "zzz" });
    render(<CinderHistory context="panel" />);
    expect(screen.getByText("history.noResult")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "history.clearSearch" }));
    expect(api.setQuery).toHaveBeenCalledWith("");
  });

  it("recherche : saisie appelle setQuery, bouton d'effacement", () => {
    const api = setApi({ query: "ab" });
    render(<CinderHistory context="panel" />);
    fireEvent.change(screen.getByRole("searchbox", { name: "history.searchLabel" }), { target: { value: "abc" } });
    expect(api.setQuery).toHaveBeenCalledWith("abc");
    fireEvent.click(screen.getByRole("button", { name: "history.clearField" }));
    expect(api.setQuery).toHaveBeenCalledWith("");
  });

  it("ouverture echouee (404, erreur) : onOpened n'est pas appele", async () => {
    setApi({ openConversation: vi.fn().mockResolvedValue(false) });
    const onOpened = vi.fn();
    render(<CinderHistory context="panel" onOpened={onOpened} />);
    fireEvent.click(screen.getByRole("button", { name: "history.open:Premiere" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpened).not.toHaveBeenCalled();
  });

  it("ouverture : clic et Entrée, puis onOpened", async () => {
    const api = setApi();
    const onOpened = vi.fn();
    render(<CinderHistory context="panel" onOpened={onOpened} />);
    const btn = screen.getByRole("button", { name: "history.open:Premiere" });
    fireEvent.click(btn);
    expect(api.openConversation).toHaveBeenCalledWith("c1");
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
    btn.focus();
    await userEvent.keyboard("{Enter}");
    expect(api.openConversation).toHaveBeenCalledTimes(2);
  });

  it("renommage : Entrée valide, Échap annule, vide refusé", async () => {
    const api = setApi();
    render(<CinderHistory context="panel" />);
    const row = () => screen.getAllByRole("listitem")[0];
    fireEvent.click(within(row()).getByRole("button", { name: "history.rename" }));
    let input = screen.getByRole("textbox", { name: "history.renameField" });
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(api.renameConversation).not.toHaveBeenCalled();
    expect(screen.getByText("history.titleRequired")).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(input, { target: { value: "Nouveau" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(api.renameConversation).toHaveBeenCalledWith("c1", "Nouveau");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "history.renameField" })).toBeNull());

    fireEvent.click(within(row()).getByRole("button", { name: "history.rename" }));
    input = screen.getByRole("textbox", { name: "history.renameField" });
    fireEvent.change(input, { target: { value: "Autre" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(api.renameConversation).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox", { name: "history.renameField" })).toBeNull();
  });

  it("suppression : modale, Annuler ne supprime rien, Supprimer appelle deleteConversation", async () => {
    const api = setApi();
    const confirmSpy = vi.spyOn(window, "confirm");
    render(<CinderHistory context="panel" />);
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("history.deleteBody:Premiere")).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "history.cancel" })),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "history.cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.deleteConversation).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.delete" }));
    const dialog2 = await screen.findByRole("dialog");
    fireEvent.click(within(dialog2).getByRole("button", { name: "history.confirmDelete" }));
    await waitFor(() => expect(api.deleteConversation).toHaveBeenCalledWith("c1"));
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  function expectAllButtonsEquipped(root: ParentNode = document.body) {
    const buttons = Array.from(root.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      expect(b.getAttribute("aria-label"), b.outerHTML).toBeTruthy();
      expect(b.querySelector("svg"), b.outerHTML).toBeTruthy();
      expect(b.getAttribute("aria-describedby"), b.outerHTML).toBeTruthy();
      expect(document.getElementById(b.getAttribute("aria-describedby")!)?.getAttribute("role")).toBe("tooltip");
    }
  }

  it("chaque bouton a icône, aria-label et info-bulle : liste, renommage, états, modale", async () => {
    const { unmount } = render(<CinderHistory context="full" />);
    expectAllButtonsEquipped();
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.rename" }));
    expectAllButtonsEquipped();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "history.renameField" }), { key: "Escape" });
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.delete" }));
    await screen.findByRole("dialog");
    expectAllButtonsEquipped();
    unmount();
    for (const over of [{ conversations: [] }, { conversations: [], conversationsError: true }, { conversations: [], query: "z" }, { query: "a" }]) {
      setApi(over);
      const r = render(<CinderHistory context="panel" />);
      expectAllButtonsEquipped(r.container);
      r.unmount();
    }
  });

  it("recherche : jamais désactivée, focus et valeur conservés pendant un chargement", async () => {
    setApi({ conversationsLoading: true, query: "" });
    const { rerender } = render(<CinderHistory context="panel" />);
    const input = screen.getByRole("searchbox") as HTMLInputElement;
    expect(input.disabled).toBe(false);
    input.focus();
    setApi({ conversationsLoading: true, conversations: [], query: "ab" });
    rerender(<CinderHistory context="panel" />);
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("ab");
    expect((screen.getByRole("searchbox") as HTMLInputElement).disabled).toBe(false);
  });

  it("recherche : active après erreur, effaçable", () => {
    const api = setApi({ conversations: [], conversationsError: true, query: "ab" });
    render(<CinderHistory context="panel" />);
    expect((screen.getByRole("searchbox") as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "history.clearField" }));
    expect(api.setQuery).toHaveBeenCalledWith("");
  });

  it("résultats précédents conservés pendant le rechargement d'une recherche", () => {
    setApi({ conversationsLoading: true, query: "pre" });
    render(<CinderHistory context="panel" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("région live polie annonçant le nombre de résultats", () => {
    setApi({ query: "s" });
    render(<CinderHistory context="panel" />);
    const live = screen.getByText("history.resultsCount:2");
    expect(live.getAttribute("aria-live")).toBe("polite");
  });

  it("focus : retour au bouton Renommer après validation et après annulation", async () => {
    setApi();
    render(<CinderHistory context="panel" />);
    const renameBtn = () => within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.rename" });
    fireEvent.click(renameBtn());
    fireEvent.keyDown(screen.getByRole("textbox", { name: "history.renameField" }), { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(renameBtn()));
    fireEvent.click(renameBtn());
    const input = screen.getByRole("textbox", { name: "history.renameField" });
    fireEvent.change(input, { target: { value: "X" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "history.renameField" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(renameBtn()));
  });

  it.each([
    ["false", () => vi.fn().mockResolvedValue(false)],
    ["rejet", () => vi.fn().mockRejectedValue(new Error("x"))],
  ])("renommage en échec (%s) : l'éditeur reste ouvert avec le brouillon", async (_n, make) => {
    const api = setApi({ renameConversation: make() });
    render(<CinderHistory context="panel" />);
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.rename" }));
    const input = screen.getByRole("textbox", { name: "history.renameField" });
    fireEvent.change(input, { target: { value: "Garde" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(api.renameConversation).toHaveBeenCalledWith("c1", "Garde"));
    await new Promise((r) => setTimeout(r, 20));
    expect((screen.getByRole("textbox", { name: "history.renameField" }) as HTMLInputElement).value).toBe("Garde");
  });

  it.each([
    ["false", () => vi.fn().mockResolvedValue(false)],
    ["rejet", () => vi.fn().mockRejectedValue(new Error("x"))],
  ])("suppression en échec (%s) : le focus revient au bouton Supprimer de la ligne", async (_n, make) => {
    const api = setApi({ deleteConversation: make() });
    render(<CinderHistory context="panel" />);
    const del = () => within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.delete" });
    fireEvent.click(del());
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "history.confirmDelete" }));
    await waitFor(() => expect(api.deleteConversation).toHaveBeenCalledWith("c1"));
    await waitFor(() => expect(document.activeElement).toBe(del()));
  });

  it("modale de suppression : bouton destructif en contraste AA local", async () => {
    setApi();
    render(<CinderHistory context="panel" />);
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.delete" }));
    const btn = within(await screen.findByRole("dialog")).getByRole("button", { name: "history.confirmDelete" });
    expect(btn.className).toContain("text-red-700");
    expect(btn.className).not.toContain("text-destructive");
  });

  it("renommage : message de titre requis en contraste AA local", () => {
    render(<CinderHistory context="panel" />);
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.rename" }));
    const input = screen.getByRole("textbox", { name: "history.renameField" });
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    const msg = screen.getByRole("alert");
    expect(msg.className).toContain("text-red-700");
    expect(msg.className).not.toContain("text-destructive");
  });

  it("titre vide : repli sur la conversation sans titre dans la ligne et son aria-label", () => {
    setApi({ conversations: [{ id: "c9", title: "", lastMessageAt: NOW }] });
    render(<CinderHistory context="panel" />);
    expect(screen.getByRole("button", { name: "history.open:newConversation" })).toBeTruthy();
  });

  it("Échap du renommage ne remonte pas (ni React ni natif)", () => {
    setApi();
    const outer = vi.fn();
    const nativeOuter = vi.fn();
    document.addEventListener("keydown", nativeOuter);
    render(
      <div onKeyDown={outer}>
        <CinderHistory context="panel" />
      </div>,
    );
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.rename" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "history.renameField" }), { key: "Escape" });
    document.removeEventListener("keydown", nativeOuter);
    expect(outer).not.toHaveBeenCalled();
    expect(nativeOuter).not.toHaveBeenCalled();
  });

  it("focus : après suppression, ligne suivante ; sinon précédente ; sinon recherche", async () => {
    // première ligne supprimée : focus sur la suivante
    setApi();
    const first = render(<CinderHistory context="panel" />);
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.delete" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "history.confirmDelete" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "history.open:Seconde" })));
    first.unmount();
    // dernière ligne supprimée : focus sur la précédente
    setApi();
    const second = render(<CinderHistory context="panel" />);
    fireEvent.click(within(screen.getAllByRole("listitem")[1]).getByRole("button", { name: "history.delete" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "history.confirmDelete" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "history.open:Premiere" })));
    second.unmount();
    // ligne unique : focus sur la recherche
    setApi({ conversations: [CONVS[0]] });
    render(<CinderHistory context="panel" />);
    fireEvent.click(screen.getByRole("button", { name: "history.delete" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "history.confirmDelete" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("searchbox")));
  });

  it("focus : annulation de la modale rend le focus au bouton Supprimer de la ligne", async () => {
    setApi();
    render(<CinderHistory context="panel" />);
    const del = () => within(screen.getAllByRole("listitem")[1]).getByRole("button", { name: "history.delete" });
    fireEvent.click(del());
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "history.cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(del()));
  });

  it("renommage : l'info-bulle de validation est rendue dans le body (pas de rognage dans le panneau)", () => {
    render(<CinderHistory context="panel" />);
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "history.rename" }));
    fireEvent.focus(screen.getByRole("button", { name: "history.renameConfirm" }));
    const tip = screen.getAllByRole("tooltip").find((el) => !el.hasAttribute("hidden") && el.textContent?.includes("history.renameConfirm"));
    expect(tip?.parentElement).toBe(document.body);
  });
});
