// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastApi = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), toastApi) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: "super_admin" } }, status: "authenticated" }),
}));
vi.mock("@/i18n/routing", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import Page from "./page";

const provider = { id: "p1", name: "p", displayName: "Prov", connectorType: "openai_compatible", apiBaseUrl: null, defaultModel: null, isEnabled: true, isDefault: true, pricing: null, icon: null, color: null, config: null, createdAt: "" };
const row = (usageType: string, model: string) => ({ id: usageType, usageType, providerId: "p1", model, fallbackProviderId: null, fallbackModel: null, timeoutSeconds: 30, maxRetries: 1, isEnabled: true });

const h = { assignments: true, providers: [provider] as unknown[], providersStatus: 200, assignmentsStatus: 200, calls: [] as { url: string; method: string }[] };

beforeEach(() => {
  h.providers = [provider];
  h.assignments = true;
  h.providersStatus = 200;
  h.assignmentsStatus = 200;
  h.calls = [];
  toastApi.success.mockReset();
  toastApi.error.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      h.calls.push({ url, method });
      if (url === "/api/admin/ai/providers") return new Response(JSON.stringify(h.providers), { status: h.providersStatus });
      if (url === "/api/admin/ai/assignments" && method === "GET")
        return new Response(JSON.stringify(h.assignments ? [row("chat", "m-chat")] : []), { status: h.assignmentsStatus });
      return new Response("{}");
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
    </NextIntlClientProvider>,
  );
const puts = () => h.calls.filter((c) => c.method !== "GET");

describe("page Modèles par usage", () => {
  it("affiche le tableau d'assignation avec la valeur lue", async () => {
    renderPage();
    expect(await screen.findByDisplayValue("m-chat")).toBeTruthy();
    expect(screen.getByText("Assignation modèle par usage")).toBeTruthy();
  });

  it("aucun fournisseur actif ni assignation : état vide avec bouton vers Fournisseurs, sans tableau", async () => {
    h.providers = [{ ...provider, isEnabled: false }];
    h.assignments = false;
    renderPage();
    expect(await screen.findByText("Aucun fournisseur actif à assigner")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Fournisseurs|Ajouter un fournisseur/ });
    expect(link.getAttribute("href")).toBe("/admin/ai/providers");
    expect(screen.queryByText("Assignation modèle par usage")).toBeNull();
  });

  it("aucun fournisseur actif mais des assignations : encart au-dessus et tableau éditable", async () => {
    h.providers = [{ ...provider, isEnabled: false }];
    renderPage();
    expect(await screen.findByText("Aucun fournisseur actif à assigner")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Fournisseurs|Ajouter un fournisseur/ }).getAttribute("href")).toBe("/admin/ai/providers");
    expect(await screen.findByDisplayValue("m-chat")).toBeTruthy();
  });

  it("liste des fournisseurs en erreur : Réessayer, aucun champ, aucun PUT", async () => {
    h.providersStatus = 500;
    renderPage();
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    expect(screen.queryByDisplayValue("m-chat")).toBeNull();
    h.providersStatus = 200;
    fireEvent.click(retry);
    expect(await screen.findByDisplayValue("m-chat")).toBeTruthy();
    expect(puts()).toHaveLength(0);
  });

  it("assignations illisibles : Réessayer, aucun champ édité", async () => {
    h.assignmentsStatus = 500;
    renderPage();
    await screen.findByRole("button", { name: "Réessayer" });
    expect(screen.queryByText("Assignation modèle par usage")).toBeNull();
    await waitFor(() => expect(puts()).toHaveLength(0));
  });
});
