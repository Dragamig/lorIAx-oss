// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import fr from "../../../../messages/fr.json";

vi.mock("next-intl", () => ({
  useTranslations: () => (k: string, v?: Record<string, unknown>) => {
    const msg = (fr.auth.mfaProfile as Record<string, string>)[k] ?? k;
    return v ? msg.replace(/\{(\w+)\}/g, (_, n) => String(v[n])) : msg;
  },
}));
const signOutMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/offline/clear-client-data", () => ({ signOutAndClearClientData: signOutMock }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("./totp-enrollment", () => ({
  TotpEnrollment: ({ onCancel }: { onCancel: () => void }) => (
    <div>
      enrôlement
      <button onClick={onCancel}>stop</button>
    </div>
  ),
}));

import { SecuritySection } from "./security-section";

const factor = { id: "f1", type: "totp", name: "Mon app", createdAt: "2026-10-12T08:00:00Z", lastUsedAt: null };
const fetchMock = vi.fn();

function respond(body: unknown, status = 200) {
  return Promise.resolve({ ok: status < 400, status, json: async () => body });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("section Sécurité du profil", () => {
  it("affiche le chargement puis la liste des méthodes", async () => {
    fetchMock.mockReturnValue(respond({ factors: [factor], backupCodesRemaining: 8, required: false }));
    render(<SecuritySection email="a@b.fr" />);
    expect(screen.getByText("Chargement…")).toBeTruthy();
    expect(await screen.findByText("Mon app")).toBeTruthy();
    expect(screen.getByText("Jamais utilisée", { exact: false })).toBeTruthy();
    expect(screen.getByText("8 codes restants sur 10")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Retirer Mon app" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("désactive le retrait du dernier facteur d'un admin", async () => {
    fetchMock.mockReturnValue(respond({ factors: [factor], backupCodesRemaining: 8, required: true }));
    render(<SecuritySection email="a@b.fr" />);
    const btn = (await screen.findByRole("button", { name: "Retirer Mon app" })) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it("autorise le retrait d'un facteur d'admin quand il en reste un autre", async () => {
    fetchMock.mockReturnValue(
      respond({ factors: [factor, { ...factor, id: "f2", name: "Autre" }], backupCodesRemaining: 8, required: true }),
    );
    render(<SecuritySection email="a@b.fr" />);
    const btn = (await screen.findByRole("button", { name: "Retirer Mon app" })) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
  });

  it("affiche l'état vide et désactive la régénération", async () => {
    fetchMock.mockReturnValue(respond({ factors: [], backupCodesRemaining: 0, required: false }));
    render(<SecuritySection email="a@b.fr" />);
    expect(await screen.findByText("Aucune méthode active.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Activez d'abord une méthode MFA" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("affiche l'erreur de chargement avec un bouton Réessayer", async () => {
    fetchMock.mockReturnValue(respond({}, 500));
    render(<SecuritySection email="a@b.fr" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Impossible de charger");
    expect(screen.getByRole("button", { name: "Recharger la liste des méthodes" })).toBeTruthy();
  });

  it("retire une méthode après ressaisie du mot de passe", async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return respond({ ok: true });
      return respond({ factors: [factor, { ...factor, id: "f2", name: "Autre" }], backupCodesRemaining: 8, required: false });
    });
    render(<SecuritySection email="a@b.fr" />);
    fireEvent.click(await screen.findByRole("button", { name: "Retirer Mon app" }));
    fireEvent.change(await screen.findByLabelText("Mot de passe"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmer le retrait de la méthode" }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "DELETE");
      expect(call?.[0]).toBe("/api/auth/mfa/factors/f1");
      expect(JSON.parse((call?.[1] as RequestInit).body as string)).toEqual({ password: "secret" });
    });
  });

  it("affiche les nouveaux codes une seule fois après régénération", async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return respond({ backupCodes: ["aaaa-bbbb", "cccc-dddd"] });
      return respond({ factors: [factor], backupCodesRemaining: 8, required: false });
    });
    render(<SecuritySection email="a@b.fr" />);
    fireEvent.click(await screen.findByRole("button", { name: "Régénérer les codes de secours (les anciens deviennent invalides)" }));
    fireEvent.change(await screen.findByLabelText("Mot de passe"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmer la régénération des codes" }));
    expect(await screen.findByText("aaaa-bbbb")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Télécharger les codes (fichier texte)" })).toBeTruthy();
  });

  it("propose de se reconnecter quand le serveur répond reauth_required", async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return respond({ code: "reauth_required" }, 403);
      return respond({ factors: [factor], backupCodesRemaining: 8, required: false });
    });
    render(<SecuritySection email="a@b.fr" />);
    fireEvent.click(await screen.findByRole("button", { name: "Régénérer les codes de secours (les anciens deviennent invalides)" }));
    fireEvent.change(await screen.findByLabelText("Mot de passe"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmer la régénération des codes" }));
    expect((await screen.findByText("Votre connexion est trop ancienne pour confirmer cette action.")).textContent).toBeTruthy();
    expect(screen.queryByText("Mot de passe incorrect.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Se déconnecter puis se reconnecter pour confirmer cette action" }));
    await waitFor(() => expect(signOutMock).toHaveBeenCalledTimes(1));
    const arg = signOutMock.mock.calls[0] as unknown as [{ callbackUrl: string }];
    expect(arg[0].callbackUrl).toMatch(/^\/login\?callbackUrl=/);
  });

  it("compte LDAP : pas de champ mot de passe, confirmation active et corps vide", async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return respond({ backupCodes: ["aaaa-bbbb"] });
      return respond({ factors: [factor], backupCodesRemaining: 8, required: false, hasLocalPassword: false });
    });
    render(<SecuritySection email="a@b.fr" />);
    fireEvent.click(await screen.findByRole("button", { name: "Régénérer les codes de secours (les anciens deviennent invalides)" }));
    await screen.findByRole("button", { name: "Confirmer la régénération des codes" });
    expect(screen.queryByLabelText("Mot de passe")).toBeNull();
    const btn = screen.getByRole("button", { name: "Confirmer la régénération des codes" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(await screen.findByText("aaaa-bbbb")).toBeTruthy();
    const call = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST");
    expect(JSON.parse((call?.[1] as RequestInit).body as string)).toEqual({});
  });
});
