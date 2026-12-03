// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: "super_admin" } }, status: "authenticated" }),
}));

import { toast } from "sonner";
import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import Page from "./page";

const provider = { id: "p1", name: "p", displayName: "Prov", connectorType: "openai_compatible", apiBaseUrl: null, defaultModel: null, isEnabled: true, isDefault: true, pricing: null, icon: null, color: null, locality: "cloud", config: null, createdAt: "" };
const h = { status: 200, calls: [] as string[], deletes: 0 };

beforeEach(() => {
  h.status = 200;
  h.calls = [];
  h.deletes = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      h.calls.push(url);
      if (url === "/api/admin/ai/providers" && init?.method === "DELETE") {
        h.deletes += 1;
        return new Response("{}");
      }
      if (url === "/api/admin/ai/providers") return new Response(JSON.stringify([provider]), { status: h.status });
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

describe("page Fournisseurs", () => {
  it("ne garde que la liste : ni assignation par usage ni réindexation", async () => {
    renderPage();
    expect(await screen.findByText("Prov")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ajouter un fournisseur/ })).toBeTruthy();
    expect(screen.queryByText("Assignation modèle par usage")).toBeNull();
    expect(screen.queryByText("Embeddings et réindexation")).toBeNull();
    expect(h.calls).not.toContain("/api/admin/ai/assignments");
    expect(h.calls).not.toContain("/api/admin/ai/embeddings/reindex");
  });

  it("liste en erreur : message et Réessayer, pas de bouton d'ajout", async () => {
    h.status = 500;
    renderPage();
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    expect(screen.queryByRole("button", { name: /Ajouter un fournisseur/ })).toBeNull();
    h.status = 200;
    fireEvent.click(retry);
    expect(await screen.findByText("Prov")).toBeTruthy();
  });

  it("suppression : modale de l'application, jamais confirm() natif ; rien n'est supprimé avant confirmation", async () => {
    const nativeConfirm = vi.fn(() => true);
    vi.stubGlobal("confirm", nativeConfirm);
    renderPage();
    await screen.findByText("Prov");
    fireEvent.click(screen.getByRole("button", { name: "Supprimer Prov" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Supprimer ce fournisseur ?");
    expect(dialog.textContent).toContain("Prov");
    expect(h.deletes).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.deletes).toBe(0);
    expect(nativeConfirm).not.toHaveBeenCalled();
  });

  it("suppression confirmée : un seul DELETE et toast de succès", async () => {
    renderPage();
    await screen.findByText("Prov");
    fireEvent.click(screen.getByRole("button", { name: "Supprimer Prov" }));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(h.deletes).toBe(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Fournisseur supprimé."));
  });
});
