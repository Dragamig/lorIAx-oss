// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastApi = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastApi }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: "admin" } }, status: "authenticated" }),
}));
vi.mock("@/components/admin/module-activation-notice", () => ({ ModuleActivationNotice: () => null }));

import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import Page from "./page";

type Calls = { url: string; method: string; body?: Record<string, unknown> }[];
const h = { settings: {} as Record<string, unknown>, status: 200, calls: [] as Calls };

beforeEach(() => {
  h.calls = [];
  h.status = 200;
  h.settings = { ai_alerts: { thresholdWarning: 70, notificationEmail: "a@b.fr", retention: { retentionDays: 30 } } };
  toastApi.success.mockReset();
  toastApi.error.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      h.calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (method === "PUT") return new Response(JSON.stringify({ success: true }));
      return new Response(JSON.stringify(h.settings), { status: h.status });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderPage = () =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <Page />
      <a href="/fr/admin/ai/logs">Autre page</a>
    </NextIntlClientProvider>,
  );
const puts = () => h.calls.filter((c) => c.method === "PUT");
const saveButton = () => screen.getByRole("button", { name: /Enregistrer/ }) as HTMLButtonElement;


describe("page Alertes et rétention", () => {
  it("affiche les valeurs lues, complétées par les défauts", async () => {
    renderPage();
    expect(((await screen.findByLabelText("Seuil d'avertissement (%)")) as HTMLInputElement).value).toBe("70");
    expect((screen.getByLabelText("Seuil critique (%)") as HTMLInputElement).value).toBe("100");
    expect((screen.getByLabelText("Durée de rétention (jours)") as HTMLInputElement).value).toBe("30");
    expect(screen.getByTestId("retention-store-content").getAttribute("aria-checked")).toBe("true");
  });

  it("modification puis Enregistrer : PUT avec la seule clé ai_alerts, rétention imbriquée", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("Durée de rétention (jours)"), { target: { value: "45" } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(puts()).toHaveLength(1));
    const body = puts()[0].body as { ai_alerts: { thresholdWarning: number; retention: { retentionDays: number } } };
    expect(Object.keys(body)).toEqual(["ai_alerts"]);
    expect(body.ai_alerts.thresholdWarning).toBe(70);
    expect(body.ai_alerts.retention.retentionDays).toBe(45);
  });

  it("Annuler du toast ré-écrit l ancienne valeur", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("Seuil critique (%)"), { target: { value: "150" } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastApi.success).toHaveBeenCalled());
    await toastApi.success.mock.calls[0][1].action.onClick();
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect((puts()[1].body as { ai_alerts: { thresholdCritical: number } }).ai_alerts.thresholdCritical).toBe(100);
  });

  it("lecture en 500 : état d erreur, aucun champ, aucun PUT", async () => {
    h.status = 500;
    renderPage();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByLabelText("Seuil critique (%)")).toBeNull();
    expect(puts()).toHaveLength(0);
    expect(toastApi.success).not.toHaveBeenCalled();
  });

  it("modifications non enregistrées : un lien interne ouvre le dialogue de sortie", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("Email de notification"), { target: { value: "x@y.fr" } });
    fireEvent.click(screen.getByText("Autre page"));
    expect(await screen.findByText("Rester")).toBeTruthy();
    fireEvent.click(screen.getByText("Rester"));
    expect(push).not.toHaveBeenCalled();
  });
});
