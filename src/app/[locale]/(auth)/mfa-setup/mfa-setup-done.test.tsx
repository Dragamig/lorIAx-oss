// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";

const getSession = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();
const assign = vi.fn();

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k, useLocale: () => "fr" }));
vi.mock("next-auth/react", () => ({ getSession: () => getSession() }));
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) } }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/i18n/routing", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/offline/clear-client-data", () => ({ signOutAndClearClientData: vi.fn() }));
vi.mock("@/components/auth/mfa/totp-enrollment", () => ({
  TotpEnrollment: ({ onDone }: { onDone: () => void }) => <button onClick={onDone}>terminer</button>,
}));
vi.mock("@/components/auth/mfa/passkey-enrollment", () => ({
  PasskeyEnrollment: ({ onDone }: { onDone: () => void }) => <button onClick={onDone}>terminer-passkey</button>,
}));

import MfaSetupPage from "./page";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ hasLocalPassword: true }) })));
  Object.defineProperty(window, "location", { value: { assign }, writable: true, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openEnrollmentAndFinish() {
  render(<MfaSetupPage />);
  fireEvent.click(screen.getByLabelText("configureTotpTip"));
  fireEvent.click(await screen.findByText("terminer"));
}

describe("mfa-setup : Terminer", () => {
  it("ouvre l'application par navigation complète quand le jeton ne porte plus l'obligation", async () => {
    getSession.mockResolvedValue({ user: { email: "a@b.fr", mfaEnrollRequired: false } });
    await openEnrollmentAndFinish();
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/fr"));
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("ne navigue pas et prévient quand le jeton porte encore l'obligation (fail-closed)", async () => {
    getSession.mockResolvedValue({ user: { email: "a@b.fr", mfaEnrollRequired: true } });
    await openEnrollmentAndFinish();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("sessionNotRefreshed"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("ne navigue pas quand la session est introuvable", async () => {
    getSession.mockResolvedValue(null);
    await openEnrollmentAndFinish();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("sessionNotRefreshed"));
    expect(assign).not.toHaveBeenCalled();
  });
});
