// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastApi = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastApi }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const role = vi.hoisted(() => ({ value: "super_admin" }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: role.value } }, status: "authenticated" }),
}));
vi.mock("@/components/admin/module-activation-notice", () => ({ ModuleActivationNotice: () => null }));

import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import Page from "./page";

type Calls = { url: string; method: string; body?: Record<string, unknown> }[];
const h = {
  settings: {} as Record<string, unknown>,
  status: 200,
  health: { whisper: { status: "up", latency: 12 } } as Record<string, unknown>,
  ollamaStatus: 200,
  calls: [] as Calls,
};

beforeEach(() => {
  role.value = "super_admin";
  h.calls = [];
  h.status = 200;
  h.ollamaStatus = 200;
  h.settings = {
    transcription: { engine: "whisper", vocabulary: "LorIAx" },
    whisper: { whisperEnabled: true, whisperApiUrl: "http://w:9000", whisperModel: "Systran/faster-whisper-medium", whisperLanguage: "fr", whisperDiarize: false },
    voxtral: { voxtralEnabled: false },
    ollama: { ollamaEnabled: true, ollamaBaseUrl: "http://o:11434", ollamaDefaultModel: "gemma3:4b" },
  };
  toastApi.success.mockReset();
  toastApi.error.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      h.calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === "/api/admin/services/health") return new Response(JSON.stringify(h.health));
      if (url === "/api/admin/services/ollama-models") {
        if (h.ollamaStatus !== 200) return new Response(JSON.stringify({ error: "KO" }), { status: h.ollamaStatus });
        return new Response(JSON.stringify({ models: [{ name: "gemma3:4b", size: 3e9 }] }));
      }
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
    </NextIntlClientProvider>,
  );
const puts = () => h.calls.filter((c) => c.method === "PUT");
const saveButton = () => screen.getByRole("button", { name: /Enregistrer/ }) as HTMLButtonElement;

describe("page Services auto-hébergés", () => {
  it("super administrateur : champs lus, PUT avec transcription, whisper sans whisperEnabled, voxtral, ollama", async () => {
    renderPage();
    const url = (await screen.findByLabelText("URL du service", { selector: "#whisper-url" })) as HTMLInputElement;
    expect(url.value).toBe("http://w:9000");
    fireEvent.change(url, { target: { value: "http://w:9100" } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(puts()).toHaveLength(1));
    const body = puts()[0].body as Record<string, Record<string, unknown>>;
    expect(Object.keys(body).sort()).toEqual(["ollama", "transcription", "voxtral", "whisper"]);
    expect(body.whisper.whisperApiUrl).toBe("http://w:9100");
    expect("whisperEnabled" in body.whisper).toBe(false);
    expect(toastApi.success).toHaveBeenCalled();
  });

  it("administrateur d'organisation : encart instance seule, aucun champ, aucun PUT, aucun appel Ollama", async () => {
    role.value = "admin";
    h.settings = {};
    renderPage();
    expect(await screen.findByText("Réglages réservés à l'administration d'instance")).toBeTruthy();
    expect(document.querySelector("#whisper-url")).toBeNull();
    expect(document.querySelector("#ollama-url")).toBeNull();
    expect(puts()).toHaveLength(0);
    expect(h.calls.some((c) => c.url.includes("ollama-models"))).toBe(false);
    expect(h.calls.some((c) => c.url.includes("services/health"))).toBe(false);
  });

  it("lecture en 500 : état d'erreur, aucun champ, aucun PUT", async () => {
    h.status = 500;
    renderPage();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(document.querySelector("#whisper-url")).toBeNull();
    expect(puts()).toHaveLength(0);
    expect(toastApi.success).not.toHaveBeenCalled();
  });

  it("Tester la connexion appelle /api/admin/services/health et affiche le badge", async () => {
    renderPage();
    await screen.findByLabelText("URL du service", { selector: "#whisper-url" });
    fireEvent.click(screen.getByRole("button", { name: "Tester la connexion Faster-Whisper" }));
    expect(await screen.findByText(/En ligne \(12 ms\)/)).toBeTruthy();
    expect(h.calls.some((c) => c.url === "/api/admin/services/health")).toBe(true);
  });

  it("liste Ollama en erreur : message sans bloquer le reste", async () => {
    h.ollamaStatus = 502;
    renderPage();
    expect(await screen.findByText(/KO/)).toBeTruthy();
    expect(screen.getByLabelText("URL du service", { selector: "#whisper-url" })).toBeTruthy();
    expect(screen.getByLabelText("Modèle par défaut (saisie manuelle)")).toBeTruthy();
  });

  it("télécharger un modèle : POST puis toast de succès", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("Ajouter un modèle"), { target: { value: "mistral:7b" } });
    fireEvent.click(screen.getByRole("button", { name: "Télécharger le modèle" }));
    await waitFor(() => expect(toastApi.success).toHaveBeenCalledWith("Modèle mistral:7b téléchargé"));
    expect(h.calls.some((c) => c.method === "POST" && c.url === "/api/admin/services/ollama-models")).toBe(true);
  });
});
