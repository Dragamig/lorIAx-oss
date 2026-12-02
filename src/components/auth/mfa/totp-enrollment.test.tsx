// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import fr from "../../../../messages/fr.json";

vi.mock("next-intl", () => ({
  useTranslations: () => (k: string, v?: Record<string, unknown>) => {
    const msg = (fr.auth.mfa as Record<string, string>)[k] ?? k;
    return v ? msg.replace(/\{(\w+)\}/g, (_, n) => String(v[n])) : msg;
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { TotpEnrollment } from "./totp-enrollment";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

describe("TotpEnrollment", () => {
  it("avec mot de passe local : champ présent, bouton désactivé tant qu'il est vide", () => {
    render(<TotpEnrollment email="a@b.fr" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByLabelText("Mot de passe")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Continuer" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sans mot de passe local : pas de champ, bouton actif, corps vide", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ factorId: "f1", secret: "S", qrDataUrl: "data:image/png;base64,xx" }),
    });
    render(<TotpEnrollment email="a@b.fr" hasLocalPassword={false} onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByLabelText("Mot de passe")).toBeNull();
    const btn = screen.getByRole("button", { name: "Continuer" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({});
  });
});
