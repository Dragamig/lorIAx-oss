// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import fr from "../../../../messages/fr.json";

vi.mock("next-intl", () => ({
  useTranslations: () => (k: string, v?: Record<string, unknown>) => {
    const msg = (fr.auth.mfa as Record<string, string>)[k] ?? k;
    return v ? msg.replace(/\{(\w+)\}/g, (_, n) => String(v[n])) : msg;
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const signOutMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/offline/clear-client-data", () => ({ signOutAndClearClientData: signOutMock }));

vi.mock("@simplewebauthn/browser", () => ({
  WebAuthnAbortService: { cancelCeremony: vi.fn() },
  browserSupportsWebAuthn: () => true,
  startRegistration: vi.fn(),
}));

import { TotpEnrollment } from "./totp-enrollment";
import { PasskeyEnrollment } from "./passkey-enrollment";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  signOutMock.mockClear();
});

async function submitPassword() {
  fireEvent.change(await screen.findByLabelText("Mot de passe"), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
}

describe.each([
  ["TotpEnrollment", () => <TotpEnrollment email="a@b.fr" onDone={() => {}} onCancel={() => {}} />],
  ["PasskeyEnrollment", () => <PasskeyEnrollment email="a@b.fr" onDone={() => {}} onCancel={() => {}} />],
])("%s : reauth_required", (_name, ui) => {
  it("affiche le message et propose de se reconnecter", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ code: "reauth_required" }) })));
    render(ui());
    await submitPassword();
    expect(await screen.findByText(fr.auth.mfa.reauthRequired)).toBeTruthy();
    expect(screen.queryByText(fr.auth.mfa.reauthFailed)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: fr.auth.mfa.reauthLoginTip }));
    await waitFor(() => expect(signOutMock).toHaveBeenCalledTimes(1));
  });
});
