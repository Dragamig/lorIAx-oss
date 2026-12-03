// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Bot } from "lucide-react";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import { AiSettingsFrame, type AiSettingsFrameProps } from "./ai-settings-frame";

function setup(over: Partial<AiSettingsFrameProps> = {}) {
  const props: AiSettingsFrameProps = {
    title: "Assistant Cinder",
    icon: Bot,
    status: "ready",
    onRetry: vi.fn(),
    isDirty: false,
    saving: false,
    onSave: vi.fn(async () => true),
    onDiscard: vi.fn(),
    children: (
      <div>
        <a href="/fr/admin/ai/logs">Autre page</a>
        <input aria-label="champ" />
      </div>
    ),
    ...over,
  };
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <AiSettingsFrame {...props} />
    </NextIntlClientProvider>
  );
  return props;
}

afterEach(() => {
  cleanup();
  push.mockReset();
});

describe("AiSettingsFrame", () => {
  it("état d'erreur : alerte, Réessayer, aucun enfant", () => {
    const p = setup({ status: "error" });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByLabelText("champ")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(p.onRetry).toHaveBeenCalled();
  });

  it("chargement : zone status, aucun enfant", () => {
    setup({ status: "loading" });
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByLabelText("champ")).toBeNull();
  });

  it("propre : Annuler désactivé avec info-bulle explicative", () => {
    setup();
    const btn = screen.getByRole("button", { name: "Annuler" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.focus(btn.parentElement as HTMLElement);
    expect(screen.getByText("Aucune modification à annuler")).toBeTruthy();
  });

  it("modifié : Annuler appelle onDiscard", () => {
    const p = setup({ isDirty: true });
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(p.onDiscard).toHaveBeenCalled();
  });

  it("lien interne avec modifications : dialogue, Rester ferme sans naviguer", async () => {
    setup({ isDirty: true });
    fireEvent.click(screen.getByText("Autre page"));
    expect(await screen.findByText("Rester")).toBeTruthy();
    fireEvent.click(screen.getByText("Rester"));
    await waitFor(() => expect(screen.queryByText("Rester")).toBeNull());
    expect(push).not.toHaveBeenCalled();
  });

  it("Enregistrer et quitter : enregistre puis navigue seulement en cas de succès", async () => {
    const p = setup({ isDirty: true });
    fireEvent.click(screen.getByText("Autre page"));
    fireEvent.click(await screen.findByText("Enregistrer et quitter"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/fr/admin/ai/logs"));
    expect(p.onSave).toHaveBeenCalled();
  });
});
