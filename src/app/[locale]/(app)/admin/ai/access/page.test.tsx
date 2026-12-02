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
  h.settings = { rolePermissions: { viewer: { canUseAI: true, canUsePlayground: false, canViewLogs: false } }, ai_global: { enabled: true } };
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


describe("page Accès et permissions", () => {
  it("affiche les valeurs lues, complétées par les défauts", async () => {
    renderPage();
    const sw = await screen.findByTestId("perm-viewer-canUseAI");
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("perm-viewer-canUsePlayground").getAttribute("aria-checked")).toBe("false");
    expect(saveButton().disabled).toBe(true);
  });

  it("modification puis Enregistrer : PUT avec la seule clé rolePermissions", async () => {
    renderPage();
    fireEvent.click(await screen.findByTestId("perm-editor-canViewLogs"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(Object.keys(puts()[0].body ?? {})).toEqual(["rolePermissions"]);
    await waitFor(() => expect(toastApi.success).toHaveBeenCalled());
  });

  it("Annuler du toast ré-écrit l ancienne valeur", async () => {
    renderPage();
    const before = (await screen.findByTestId("perm-viewer-canUseAI")).getAttribute("aria-checked") === "true";
    fireEvent.click(screen.getByTestId("perm-viewer-canUseAI"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastApi.success).toHaveBeenCalled());
    const action = toastApi.success.mock.calls[0][1].action;
    await action.onClick();
    await waitFor(() => expect(puts()).toHaveLength(2));
    const body = puts()[1].body as { rolePermissions: { viewer: { canUseAI: boolean } } };
    expect(body.rolePermissions.viewer.canUseAI).toBe(before);
  });

  it("lecture en 500 : état d erreur, aucun champ, aucun PUT", async () => {
    h.status = 500;
    renderPage();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByTestId("perm-viewer-canUseAI")).toBeNull();
    expect(puts()).toHaveLength(0);
    expect(toastApi.success).not.toHaveBeenCalled();
  });

  it("modifications non enregistrées : un lien interne ouvre le dialogue de sortie", async () => {
    renderPage();
    fireEvent.click(await screen.findByTestId("perm-admin-canUseAI"));
    fireEvent.click(screen.getByText("Autre page"));
    expect(await screen.findByText("Rester")).toBeTruthy();
    fireEvent.click(screen.getByText("Rester"));
    expect(push).not.toHaveBeenCalled();
  });
});
