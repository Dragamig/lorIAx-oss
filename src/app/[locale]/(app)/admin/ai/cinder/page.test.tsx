// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastApi = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastApi }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: "admin" } }, status: "authenticated" }),
}));
vi.mock("@/i18n/routing", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@/components/admin/module-activation-notice", () => ({ ModuleActivationNotice: () => null }));

import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import { ALL_ON_CHAT_ACTIONS } from "@/lib/ai/chat-actions-settings";
import AdminAISettingsPage from "./page";

type Calls = { url: string; method: string; body?: unknown }[];
const h = { settings: {} as Record<string, unknown>, settingsStatus: 200, aiConfigured: true, calls: [] as Calls, chatGet: () => Promise.resolve(new Response(JSON.stringify(ALL_ON_CHAT_ACTIONS))) as Promise<Response>, historyGet: () => Promise.resolve(new Response(JSON.stringify({ retentionDays: 30 }))) as Promise<Response> };

beforeEach(() => {
  h.calls = [];
  h.settings = {};
  h.settingsStatus = 200;
  h.aiConfigured = true;
  h.historyGet = () => Promise.resolve(new Response(JSON.stringify({ retentionDays: 30 })));
  h.chatGet = () => Promise.resolve(new Response(JSON.stringify(ALL_ON_CHAT_ACTIONS)));
  toastApi.success.mockReset();
  toastApi.error.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      h.calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === "/api/admin/ai/history-retention" && method === "GET") return h.historyGet();
      if (url === "/api/admin/ai/history-retention") return new Response(JSON.stringify({ success: true }));
      if (url === "/api/admin/ai/chat-actions" && method === "GET") return h.chatGet();
      if (url === "/api/admin/ai/chat-actions") return new Response(JSON.stringify({ success: true }));
      if (url === "/api/admin/ai/settings" && method === "PUT") return new Response(JSON.stringify({ success: true }));
      if (url === "/api/admin/ai/settings") return new Response(JSON.stringify(h.settings), { status: h.settingsStatus });
      if (url === "/api/help/enabled") return new Response(JSON.stringify({ aiConfigured: h.aiConfigured }));
      return new Response(JSON.stringify([]));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const saveButton = () => screen.getByRole("button", { name: /Enregistrer/ }) as HTMLButtonElement;
const chatPuts = () => h.calls.filter((c) => c.url === "/api/admin/ai/chat-actions" && c.method === "PUT");

describe("page Assistant Cinder, actions de l'assistant", () => {
  it("chargement : le réglage lu est affiché, enregistrement désactivé tant que rien n'a changé", async () => {
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <AdminAISettingsPage />
      </NextIntlClientProvider>,
    );
    await screen.findByTestId("chat-actions-section");
    expect(screen.getByTestId("chat-actions-master").getAttribute("aria-checked")).toBe("true");
    expect(saveButton().disabled).toBe(true);
  });

  it("modification : enregistrement actif, PUT du réglage sans identifiant d'organisation, toast avec Annuler", async () => {
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <AdminAISettingsPage />
      </NextIntlClientProvider>,
    );
    await screen.findByTestId("chat-actions-section");
    fireEvent.click(screen.getByTestId("chat-actions-proposeDeletes"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(chatPuts()).toHaveLength(1));
    expect(chatPuts()[0].body).toEqual({ ...ALL_ON_CHAT_ACTIONS, proposeDeletes: false });
    await waitFor(() =>
      expect(toastApi.success.mock.calls.some(([m, o]) => m === "Réglages enregistrés" && o?.action?.label === "Annuler")).toBe(true),
    );
    await waitFor(() => expect(saveButton().disabled).toBe(true));
  });

  it("Annuler après l'enregistrement : le réglage précédent est réécrit et rétabli à l'écran", async () => {
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <AdminAISettingsPage />
      </NextIntlClientProvider>,
    );
    await screen.findByTestId("chat-actions-section");
    fireEvent.click(screen.getByTestId("chat-actions-proposeDeletes"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastApi.success.mock.calls.some(([m]) => m === "Réglages enregistrés")).toBe(true));
    const [, opts] = toastApi.success.mock.calls.find(([m]) => m === "Réglages enregistrés")!;
    await opts.action.onClick();
    await waitFor(() => expect(chatPuts()).toHaveLength(2));
    expect(chatPuts()[1].body).toEqual(ALL_ON_CHAT_ACTIONS);
    await waitFor(() => expect(screen.getByTestId("chat-actions-proposeDeletes").getAttribute("aria-checked")).toBe("true"));
    expect(saveButton().disabled).toBe(true);
  });

  it("sans modification des actions : aucun PUT sur la route des actions", async () => {
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <AdminAISettingsPage />
      </NextIntlClientProvider>,
    );
    await screen.findByTestId("chat-actions-section");
    fireEvent.click(screen.getByTestId("chat-actions-master"));
    fireEvent.click(screen.getByTestId("chat-actions-master"));
    expect(saveButton().disabled).toBe(true);
    expect(chatPuts()).toHaveLength(0);
  });

  it("lecture refusée : état d'erreur, rien à éditer, aucun PUT, réessai possible", async () => {
    h.chatGet = () => Promise.resolve(new Response("{}", { status: 404 }));
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <AdminAISettingsPage />
      </NextIntlClientProvider>,
    );
    await screen.findByTestId("chat-actions-error");
    expect(screen.queryByTestId("chat-actions-master")).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(chatPuts()).toHaveLength(0);

    h.chatGet = () => Promise.resolve(new Response(JSON.stringify({ ...ALL_ON_CHAT_ACTIONS, proposeMerges: false })));
    fireEvent.click(screen.getByRole("button", { name: "Réessayer le chargement" }));
    await screen.findByTestId("chat-actions-section");
    expect(screen.getByTestId("chat-actions-proposeMerges").getAttribute("aria-checked")).toBe("false");
    expect(saveButton().disabled).toBe(true);
  });

  it("échec de l'écriture des actions : erreur annoncée, enregistrement reste possible", async () => {
    render(
      <NextIntlClientProvider locale="fr" messages={fr}>
        <AdminAISettingsPage />
      </NextIntlClientProvider>,
    );
    await screen.findByTestId("chat-actions-section");
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/admin/ai/chat-actions" && init?.method === "PUT") return new Response(JSON.stringify({ error: "Corps invalide" }), { status: 400 });
      return new Response(JSON.stringify({ success: true }));
    });
    fireEvent.click(screen.getByTestId("chat-actions-proposeCreates"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastApi.error).toHaveBeenCalledWith("Corps invalide"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
  });
});

const historyPuts = () => h.calls.filter((c) => c.url === "/api/admin/ai/history-retention" && c.method === "PUT");
const settingsPuts = () => h.calls.filter((c) => c.url === "/api/admin/ai/settings" && c.method === "PUT");
const renderPage = () =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <AdminAISettingsPage />
    </NextIntlClientProvider>,
  );
const daysInput = () => screen.getByLabelText("Délai de purge") as HTMLInputElement;

describe("page Assistant Cinder, délai de purge", () => {
  it("la lecture initiale remplit le champ, enregistrer reste désactivé", async () => {
    renderPage();
    await screen.findByTestId("cinder-history-section");
    expect(daysInput().value).toBe("30");
    expect(saveButton().disabled).toBe(true);
  });

  it("modifier le champ active Enregistrer", async () => {
    renderPage();
    await screen.findByTestId("cinder-history-section");
    fireEvent.change(daysInput(), { target: { value: "45" } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
  });

  it.each(["6", "366", "30.5", ""])("valeur invalide %j : bouton bloqué avec son info-bulle, aucune écriture", async (v) => {
    renderPage();
    await screen.findByTestId("cinder-history-section");
    fireEvent.change(daysInput(), { target: { value: v } });
    await waitFor(() => expect(saveButton().disabled).toBe(true));
    fireEvent.focus(saveButton().parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Saisissez un délai entre 7 et 365 jours");
    fireEvent.click(saveButton());
    expect(historyPuts()).toHaveLength(0);
    expect(settingsPuts()).toHaveLength(0);
  });

  it("valeur valide : un PUT { retentionDays: 45 } et aucun PUT des réglages globaux, toast avec Annuler", async () => {
    renderPage();
    await screen.findByTestId("cinder-history-section");
    fireEvent.change(daysInput(), { target: { value: "45" } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(historyPuts()).toHaveLength(1));
    expect(historyPuts()[0].body).toEqual({ retentionDays: 45 });
    expect(settingsPuts()).toHaveLength(0);
    await waitFor(() =>
      expect(toastApi.success.mock.calls.some(([m, o]) => m === "Délai de purge enregistré : 45 jours" && o?.action?.label === "Annuler")).toBe(true),
    );
    await waitFor(() => expect(saveButton().disabled).toBe(true));
  });

  it("Annuler : PUT de la valeur précédente et champ rétabli", async () => {
    renderPage();
    await screen.findByTestId("cinder-history-section");
    fireEvent.change(daysInput(), { target: { value: "45" } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastApi.success.mock.calls.some(([m]) => m === "Délai de purge enregistré : 45 jours")).toBe(true));
    const [, opts] = toastApi.success.mock.calls.find(([m]) => m === "Délai de purge enregistré : 45 jours")!;
    await opts.action.onClick();
    await waitFor(() => expect(historyPuts()).toHaveLength(2));
    expect(historyPuts()[1].body).toEqual({ retentionDays: 30 });
    await waitFor(() => expect(daysInput().value).toBe("30"));
    expect(saveButton().disabled).toBe(true);
  });

  it("sans modification du délai : aucun PUT sur sa route", async () => {
    renderPage();
    await screen.findByTestId("cinder-history-section");
    fireEvent.click(screen.getByTestId("chat-actions-proposeDeletes"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(chatPuts()).toHaveLength(1));
    expect(historyPuts()).toHaveLength(0);
  });

  it("lecture en échec : section d'erreur, aucun PUT du délai même après modification d'autres champs, Réessayer relit", async () => {
    h.historyGet = () => Promise.resolve(new Response("{}", { status: 500 }));
    renderPage();
    await screen.findByTestId("cinder-history-error");
    expect(screen.queryByLabelText("Délai de purge")).toBeNull();
    fireEvent.click(await screen.findByTestId("chat-actions-proposeDeletes"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(chatPuts()).toHaveLength(1));
    expect(historyPuts()).toHaveLength(0);

    h.historyGet = () => Promise.resolve(new Response(JSON.stringify({ retentionDays: 90 })));
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    await screen.findByTestId("cinder-history-section");
    expect(daysInput().value).toBe("90");
  });
});


const switchEl = () => screen.getByRole("switch", { name: "Activer Cinder" });

describe("page Assistant Cinder, interrupteur Activer Cinder", () => {
  it("false : éteint ; absent ou {} : allumé", async () => {
    h.settings = { help_assistant_enabled: false };
    const first = renderPage();
    await screen.findByTestId("cinder-activation");
    expect(switchEl().getAttribute("aria-checked")).toBe("false");
    first.unmount();
    h.settings = {};
    renderPage();
    await waitFor(() => expect(switchEl().getAttribute("aria-checked")).toBe("true"));
  });

  it("basculer puis enregistrer : PUT dont le corps est exactement { help_assistant_enabled: false }", async () => {
    renderPage();
    await screen.findByTestId("cinder-activation");
    fireEvent.click(switchEl());
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(settingsPuts()).toHaveLength(1));
    expect(settingsPuts()[0].body).toEqual({ help_assistant_enabled: false });
  });

  it("description exacte, sans bugs ni remontée", async () => {
    renderPage();
    const text = await screen.findByText("Bouton de l'assistant dans l'application. Désactivé, il disparaît pour tous.");
    expect(text.textContent).not.toMatch(/bug|remont/i);
  });

  it("lecture des réglages en 500 : état d'erreur, aucun interrupteur, aucun PUT", async () => {
    h.settingsStatus = 500;
    renderPage();
    await screen.findByRole("alert");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(h.calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    expect(toastApi.success).not.toHaveBeenCalled();
  });

  it("avertissement Aucune IA configurée : seulement allumé et aiConfigured faux, lien vers les fournisseurs", async () => {
    h.aiConfigured = false;
    renderPage();
    await screen.findByText("Aucune IA configurée");
    expect(screen.getByRole("link", { name: /Configurer un fournisseur IA/ }).getAttribute("href")).toBe("/admin/ai/providers");
    fireEvent.click(switchEl());
    await waitFor(() => expect(screen.queryByText("Aucune IA configurée")).toBeNull());
  });

  it("pas d'avertissement quand une IA est configurée", async () => {
    renderPage();
    await screen.findByTestId("cinder-activation");
    expect(screen.queryByText("Aucune IA configurée")).toBeNull();
  });
});

describe("enregistrement combiné", () => {
  it("un seul toast de succès, et Annuler restaure aussi l'interrupteur", async () => {
    renderPage();
    await screen.findByTestId("cinder-activation");
    await screen.findByTestId("chat-actions-section");
    fireEvent.click(switchEl());
    fireEvent.click(screen.getByTestId("chat-actions-proposeDeletes"));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(chatPuts()).toHaveLength(1));
    await waitFor(() => expect(toastApi.success.mock.calls.filter(([m]) => m === "Réglages enregistrés")).toHaveLength(1));
    expect(settingsPuts()[0].body).toEqual({ help_assistant_enabled: false });
    const [, opts] = toastApi.success.mock.calls.find(([m]) => m === "Réglages enregistrés")!;
    await opts.action.onClick();
    await waitFor(() => expect(settingsPuts()).toHaveLength(2));
    expect(settingsPuts()[1].body).toEqual({ help_assistant_enabled: true });
    expect(chatPuts()[1].body).toEqual(ALL_ON_CHAT_ACTIONS);
    await waitFor(() => expect(switchEl().getAttribute("aria-checked")).toBe("true"));
  });

  it("la purge échoue : l'écriture des actions reste la référence et n'est pas rejouée", async () => {
    renderPage();
    await screen.findByTestId("chat-actions-section");
    await screen.findByTestId("cinder-history-section");
    const base = (fetch as unknown as ReturnType<typeof vi.fn>).getMockImplementation() as (u: string, i?: RequestInit) => Promise<Response>;
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/admin/ai/history-retention" && init?.method === "PUT") return new Response("{}", { status: 500 });
      return base(url, init);
    });
    fireEvent.click(screen.getByTestId("chat-actions-proposeDeletes"));
    fireEvent.change(daysInput(), { target: { value: "45" } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastApi.error).toHaveBeenCalled());
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastApi.error.mock.calls.length).toBe(2));
    expect(chatPuts()).toHaveLength(1);
  });
});
