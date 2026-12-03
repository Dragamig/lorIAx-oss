// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

const cinder = vi.hoisted(() => ({ api: {} as Record<string, unknown> }));
vi.mock("../cinder-provider", () => ({ useCinder: () => cinder.api }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("@/i18n/routing", () => ({ usePathname: () => "/bases/abc" }));

import { CinderComposer } from "../cinder-composer";

function Harness({ initial = "", busy = false, loading = false, send, stop }: { initial?: string; busy?: boolean; loading?: boolean; send: (t: string) => boolean | void; stop?: () => void }) {
  const [draft, setDraft] = useState(initial);
  Object.assign(cinder.api, { draft, setDraft, send: (t: string) => send(t) ?? true, stop: stop ?? vi.fn(), isBusy: busy, historyStatus: loading ? "loading" : "ready" });
  return <CinderComposer />;
}
afterEach(cleanup);

const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;

describe("CinderComposer", () => {
  it("le champ a la hauteur du bouton d'envoi (py-1 + leading-5 = size-7), bouton aligne en bas", () => {
    render(<Harness send={vi.fn()} />);
    expect(box().className).toMatch(/\bpy-1\b/);
    expect(box().className).toMatch(/\bleading-5\b/);
    expect(box().parentElement?.className).toMatch(/\bitems-end\b/);
  });
  it("le brouillon vient du provider", () => {
    render(<Harness initial="abc" send={vi.fn()} />);
    expect(box().value).toBe("abc");
  });
  it("Entree envoie et vide le brouillon", () => {
    const send = vi.fn();
    render(<Harness initial="Salut" send={send} />);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(send).toHaveBeenCalledWith("Salut");
    expect(box().value).toBe("");
  });
  it("Maj+Entree n'envoie pas", () => {
    const send = vi.fn();
    render(<Harness initial="Salut" send={send} />);
    const ev = createEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    fireEvent(box(), ev);
    expect(send).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
  });
  it("Entree pendant la composition n'envoie pas", () => {
    const send = vi.fn();
    render(<Harness initial="にほん" send={send} />);
    fireEvent.compositionStart(box());
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
    fireEvent.compositionEnd(box());
    const now = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(now + 500);
    fireEvent.keyDown(box(), { key: "Enter" });
    spy.mockRestore();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("espaces seuls : Envoyer desactive avec info-bulle", () => {
    const send = vi.fn();
    render(<Harness initial="   " send={send} />);
    const btn = screen.getByRole("button", { name: "composer.send" });
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(btn);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText("composer.sendDisabledEmpty")).toBeTruthy();
  });
  it("deux Entrees rapides n'envoient qu'un message", () => {
    const send = vi.fn();
    render(<Harness initial="Salut" send={send} />);
    fireEvent.keyDown(box(), { key: "Enter" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("pendant le flux le bouton Arreter appelle stop", () => {
    const stop = vi.fn();
    render(<Harness busy send={vi.fn()} stop={stop} />);
    fireEvent.click(screen.getByRole("button", { name: "composer.stop" }));
    expect(stop).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "composer.send" })).toBeNull();
  });
  it("affiche la ligne de contexte", () => {
    render(<Harness send={vi.fn()} />);
    expect(screen.getByText("composer.context")).toBeTruthy();
  });
  it("Safari : Entree juste apres compositionend n'envoie rien", () => {
    const send = vi.fn();
    render(<Harness initial="にほん" send={send} />);
    fireEvent.compositionStart(box());
    fireEvent.compositionEnd(box());
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
  });
  it("Entree avec keyCode 229 n'envoie rien", () => {
    const send = vi.fn();
    render(<Harness initial="x" send={send} />);
    fireEvent.keyDown(box(), { key: "Enter", keyCode: 229 });
    expect(send).not.toHaveBeenCalled();
  });
  it("verrou : deux keydown dans le meme tick n'envoient qu'une fois", () => {
    const send = vi.fn();
    cinder.api = { draft: "Salut", setDraft: vi.fn(), send: send.mockReturnValue(true), stop: vi.fn(), isBusy: false };
    render(<CinderComposer />);
    const ev = () => new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    box().dispatchEvent(ev());
    box().dispatchEvent(ev());
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("occupe : Entree ne vide pas le brouillon", () => {
    const setDraft = vi.fn();
    const send = vi.fn();
    cinder.api = { draft: "Salut", setDraft, send, stop: vi.fn(), isBusy: true };
    render(<CinderComposer />);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
    expect(setDraft).not.toHaveBeenCalled();
  });
  it("l'info-bulle d'envoi utilise composer.sendHint", () => {
    render(<Harness initial="x" send={vi.fn()} />);
    expect(screen.getByRole("tooltip", { hidden: true }).textContent).toContain("composer.sendHint");
  });
});

describe("envoi refuse ou chargement", () => {
  it("send renvoie false : le brouillon est conserve et un second Entree renvoie", () => {
    const send = vi.fn().mockReturnValue(false);
    render(<Harness initial="Salut" send={send} />);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("Salut");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("chargement de conversation : Envoyer aria-disabled avec la raison, rien n'est envoye ni vide", () => {
    const send = vi.fn();
    render(<Harness initial="Salut" loading send={send} />);
    const btn = screen.getByRole("button", { name: "composer.send" });
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("tooltip", { hidden: true }).textContent).toBe("conversationLoading");
    fireEvent.click(btn);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
    expect(box().value).toBe("Salut");
  });
});

describe("Envoyer desactive", () => {
  it("un seul arret de tabulation : l'enveloppe de l'info-bulle n'est pas focalisable", () => {
    render(<Harness send={vi.fn()} />);
    const send = screen.getByRole("button", { name: "composer.send" });
    expect(send.parentElement?.getAttribute("tabindex")).toBeNull();
  });
});
