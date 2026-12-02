// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({ enabled: true, pathname: "/bases/abc", api: {} as Record<string, unknown> }));
vi.mock("../cinder-provider", () => ({ useCinder: () => h.api }));
vi.mock("../use-cinder-enabled", () => ({ useCinderEnabled: () => h.enabled }));
vi.mock("next-intl", () => ({
  useTranslations: () => (k: string, v?: { label?: string; shortcut?: string; count?: number }) =>
    k === "buttonHint" ? `${v?.label}|${v?.shortcut}` : k === "buttonPending" ? `pending:${v?.count}` : k,
}));
vi.mock("@/i18n/routing", () => ({ usePathname: () => h.pathname }));

import { CinderButton } from "../cinder-button";

function Harness() {
  return <CinderButton />;
}

beforeEach(() => {
  h.enabled = true;
  h.pathname = "/bases/abc";
  const state = { panelOpen: false };
  const api: Record<string, unknown> = {
    get panelOpen() {
      return state.panelOpen;
    },
    set panelOpen(v: boolean) {
      state.panelOpen = v;
    },
    togglePanel: vi.fn(() => {
      state.panelOpen = !state.panelOpen;
    }),
  };
  h.api = api;
});
afterEach(cleanup);

describe("CinderButton", () => {
  it("ne rend rien quand l'assistant est desactive ou l'IA non configuree", () => {
    h.enabled = false;
    const { container } = render(<Harness />);
    expect(container.innerHTML).toBe("");
  });
  it("actif : le clic bascule le panneau et aria-pressed suit", () => {
    const { rerender } = render(<Harness />);
    const btn = screen.getByRole("button", { name: "buttonOpen" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(btn);
    expect(h.api.togglePanel).toHaveBeenCalledTimes(1);
    rerender(<Harness />);
    const closeBtn = screen.getByRole("button", { name: "buttonClose" });
    expect(closeBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(closeBtn);
    expect(h.api.togglePanel).toHaveBeenCalledTimes(2);
  });
  it("sur /ai : desactive, info-bulle au focus du bouton, un seul arret de tabulation, pas de bascule", () => {
    h.pathname = "/ai";
    render(<Harness />);
    const btn = screen.getByRole("button");
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(btn);
    expect(h.api.togglePanel).not.toHaveBeenCalled();
    const wrapper = btn.parentElement as HTMLElement;
    // un seul arret de tabulation : le bouton aria-disabled, pas son enveloppe
    expect(wrapper.getAttribute("tabindex")).toBeNull();
    fireEvent.focus(btn);
    expect(screen.getByText("buttonOnFullPage|shortcutCtrl")).toBeTruthy();
    const id = btn.getAttribute("aria-describedby") as string;
    expect(document.getElementById(id)?.textContent).toBe("buttonOnFullPage|shortcutCtrl");
  });
  it("sur /ai, aria-pressed reste faux meme si le panneau est ouvert", () => {
    h.pathname = "/ai";
    (h.api as { panelOpen: boolean }).panelOpen = true;
    render(<Harness />);
    expect(screen.getByRole("button").getAttribute("aria-pressed")).toBe("false");
  });
  it("info-bulle : raccourci Ctrl sur Linux, Cmd sur macOS", () => {
    const { unmount } = render(<Harness />);
    fireEvent.focus(screen.getByRole("button"));
    expect(screen.getByText("buttonOpen|shortcutCtrl")).toBeTruthy();
    unmount();
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    render(<Harness />);
    fireEvent.focus(screen.getByRole("button"));
    expect(screen.getByText("buttonOpen|shortcutCmd")).toBeTruthy();
    vi.restoreAllMocks();
  });
  it("pastille masquee a zero", () => {
    (h.api as { pendingCount: number }).pendingCount = 0;
    const { container } = render(<Harness />);
    expect(container.querySelector("[data-cinder-badge]")).toBeNull();
    expect(screen.getByRole("button", { name: "buttonOpen" })).toBeTruthy();
  });
  it("pastille : nombre, plafonne a 9+, annoncee par l'aria-label", () => {
    (h.api as { pendingCount: number }).pendingCount = 3;
    const { container, rerender } = render(<Harness />);
    expect(container.querySelector("[data-cinder-badge]")?.textContent).toBe("3");
    expect(screen.getByRole("button", { name: "pending:3" })).toBeTruthy();
    (h.api as { pendingCount: number }).pendingCount = 12;
    rerender(<Harness />);
    expect(container.querySelector("[data-cinder-badge]")?.textContent).toBe("9+");
    expect(screen.getByRole("button", { name: "pending:12" })).toBeTruthy();
  });
});
