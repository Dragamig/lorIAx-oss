// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastApi = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), toastApi) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: "admin" } }, status: "authenticated" }),
}));
vi.mock("@/i18n/routing", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import Page from "./page";

type Calls = { url: string; method: string; body?: Record<string, unknown> }[];
const provider = { id: "p1", displayName: "Prov", isEnabled: true };
const idle = { running: false, phase: "idle", total: 0, done: 0, startedAt: null, finishedAt: null };
const h = {
  settings: {} as Record<string, unknown>,
  settingsStatus: 200,
  assignments: [] as unknown[],
  reindex: { ...idle, current: null } as unknown,
  calls: [] as Calls,
};

beforeEach(() => {
  h.settings = { rerank: { enabled: false, chat: false, help: false, search: false } };
  h.settingsStatus = 200;
  h.assignments = [];
  h.reindex = { ...idle, current: null };
  h.calls = [];
  toastApi.success.mockReset();
  toastApi.error.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      h.calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === "/api/admin/ai/settings" && method === "PUT") return new Response(JSON.stringify({ success: true }));
      if (url === "/api/admin/ai/settings") return new Response(JSON.stringify(h.settings), { status: h.settingsStatus });
      if (url === "/api/admin/ai/assignments") return new Response(JSON.stringify(h.assignments));
      if (url === "/api/admin/ai/providers") return new Response(JSON.stringify([provider]));
      if (url === "/api/admin/ai/embeddings/reindex" && method === "GET") return new Response(JSON.stringify(h.reindex));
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
const puts = () => h.calls.filter((c) => c.method === "PUT");

describe("page Recherche et indexation", () => {
  it("sans index : état vide et bouton Indexer", async () => {
    h.assignments = [{ usageType: "embeddings", providerId: "p1", model: "mistral-embed", isEnabled: true }];
    renderPage();
    expect(await screen.findByText("Aucun index")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Indexer/ })).toBeTruthy();
  });

  it("le reclassement n'écrit que la clé rerank", async () => {
    renderPage();
    const sw = await screen.findByRole("switch", { name: /Activer le reclassement/ });
    fireEvent.click(sw);
    fireEvent.click(screen.getByRole("button", { name: /^Enregistrer$/ }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    const body = puts()[0].body!;
    expect(Object.keys(body)).toEqual(["rerank"]);
    expect((body.rerank as { enabled: boolean }).enabled).toBe(true);
  });

  it("reclassement actif sans modèle assigné : avertissement et lien vers Modèles par usage", async () => {
    h.settings = { rerank: { enabled: true, chat: false, help: false, search: false } };
    renderPage();
    expect(await screen.findByText("Aucun modèle de reclassement assigné")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Assigner un modèle de reclassement/ });
    expect(link.getAttribute("href")).toBe("/admin/ai/usage");
  });

  it("réglages illisibles : Réessayer, aucun interrupteur de reclassement, aucun PUT", async () => {
    h.settingsStatus = 500;
    renderPage();
    await screen.findByRole("button", { name: "Réessayer" });
    expect(screen.queryByRole("switch", { name: /Activer le reclassement/ })).toBeNull();
    expect(puts()).toHaveLength(0);
    expect(toastApi.success).not.toHaveBeenCalled();
  });
});
