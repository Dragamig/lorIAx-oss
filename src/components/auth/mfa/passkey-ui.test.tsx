// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import fr from "../../../../messages/fr.json";

vi.mock("next-intl", () => ({
  useTranslations: () => (k: string, v?: Record<string, unknown>) => {
    const msg = (fr.auth.mfa as Record<string, string>)[k] ?? k;
    return v ? msg.replace(/\{(\w+)\}/g, (_, n) => String(v[n])) : msg;
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const wa = vi.hoisted(() => ({
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
  browserSupportsWebAuthn: vi.fn(() => true),
  WebAuthnAbortService: { cancelCeremony: vi.fn() },
}));
vi.mock("@simplewebauthn/browser", () => wa);

import { PasskeyLoginButton } from "./passkey-login-button";
import { PasskeyEnrollment } from "./passkey-enrollment";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  wa.startAuthentication.mockReset();
  wa.startRegistration.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data });

describe("PasskeyLoginButton", () => {
  it("transmet l'assertion signée au second facteur", async () => {
    fetchMock.mockResolvedValue(ok({ challenge: "c" }));
    wa.startAuthentication.mockResolvedValue({ id: "cred" });
    const onAssertion = vi.fn();
    render(<PasskeyLoginButton email="a@b.fr" password="pw" onAssertion={onAssertion} />);
    fireEvent.click(screen.getByRole("button", { name: "Se connecter avec une clé d'accès (WebAuthn)" }));
    await waitFor(() => expect(onAssertion).toHaveBeenCalledWith(JSON.stringify({ id: "cred" })));
  });

  it("affiche l'erreur quand le navigateur annule", async () => {
    fetchMock.mockResolvedValue(ok({ challenge: "c" }));
    wa.startAuthentication.mockRejectedValue(new Error("NotAllowedError"));
    const onAssertion = vi.fn();
    render(<PasskeyLoginButton email="a@b.fr" password="pw" onAssertion={onAssertion} />);
    fireEvent.click(screen.getByRole("button", { name: "Se connecter avec une clé d'accès (WebAuthn)" }));
    expect((await screen.findByRole("alert")).textContent).toContain("n'a pas été validée");
    expect(onAssertion).not.toHaveBeenCalled();
  });

  it("n'affiche rien quand le navigateur ne gère pas WebAuthn", () => {
    wa.browserSupportsWebAuthn.mockReturnValueOnce(false);
    const { container } = render(<PasskeyLoginButton email="a@b.fr" password="pw" onAssertion={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("PasskeyEnrollment", () => {
  it("exige le mot de passe, puis enregistre la clé et affiche les codes de secours", async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ challenge: "reg" }))
      .mockResolvedValueOnce(ok({ ok: true, backupCodes: ["aaaa-bbbb"] }));
    wa.startRegistration.mockResolvedValue({ id: "cred" });
    const onDone = vi.fn();
    render(<PasskeyEnrollment email="a@b.fr" onDone={onDone} onCancel={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Mot de passe"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    await screen.findByLabelText("Nom de la clé");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ password: "pw" });

    fireEvent.change(screen.getByLabelText("Nom de la clé"), { target: { value: "Ma clé" } });
    fireEvent.click(screen.getByRole("button", { name: "Lancer l'enregistrement dans le navigateur" }));
    expect(await screen.findByText("aaaa-bbbb")).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ response: { id: "cred" }, name: "Ma clé" });
  });

  it("signale un mot de passe refusé sans demander la clé", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403, json: async () => ({}) });
    render(<PasskeyEnrollment email="a@b.fr" onDone={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Mot de passe"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Mot de passe incorrect");
    expect(wa.startRegistration).not.toHaveBeenCalled();
  });

  it("propose de réessayer quand le navigateur refuse", async () => {
    fetchMock.mockResolvedValueOnce(ok({ challenge: "reg" }));
    wa.startRegistration.mockRejectedValue(new Error("NotAllowedError"));
    render(<PasskeyEnrollment email="a@b.fr" onDone={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Mot de passe"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
    await screen.findByLabelText("Nom de la clé");
    fireEvent.click(screen.getByRole("button", { name: "Lancer l'enregistrement dans le navigateur" }));
    expect(await screen.findByText("Enregistrement impossible")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Relancer la demande au navigateur" })).toBeTruthy();
  });

  it("sans mot de passe local : pas de champ, bouton actif, corps vide", async () => {
    fetchMock.mockResolvedValueOnce(ok({ challenge: "reg" }));
    render(<PasskeyEnrollment email="a@b.fr" hasLocalPassword={false} onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByLabelText("Mot de passe")).toBeNull();
    const btn = screen.getByRole("button", { name: "Continuer" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await screen.findByLabelText("Nom de la clé");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({});
  });
});
