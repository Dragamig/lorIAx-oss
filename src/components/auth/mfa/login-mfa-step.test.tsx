// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import fr from "../../../../messages/fr.json";

vi.mock("next-intl", () => ({
  useTranslations: () => (k: string, v?: Record<string, unknown>) => {
    const msg = (fr.auth.mfa as Record<string, string>)[k] ?? k;
    return v ? msg.replace(/\{(\w+)\}/g, (_, n) => String(v[n])) : msg;
  },
}));
vi.mock("next/image", () => ({ default: () => null }));

import { LoginMfaStep } from "./login-mfa-step";

afterEach(cleanup);

function setup(props: Partial<React.ComponentProps<typeof LoginMfaStep>> = {}) {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(<LoginMfaStep loading={false} error={null} onSubmit={onSubmit} onCancel={onCancel} {...props} />);
  return { onSubmit, onCancel };
}

describe("étape MFA de la connexion", () => {
  it("soumet le code dès le sixième chiffre collé", () => {
    const { onSubmit } = setup();
    fireEvent.paste(screen.getByLabelText("Chiffre 1"), { clipboardData: { getData: () => "123456" } });
    expect(onSubmit).toHaveBeenCalledWith({ totp: "123456" });
  });

  it("bascule sur le code de secours et le soumet", () => {
    const { onSubmit } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Saisir un code de secours à usage unique" }));
    fireEvent.change(screen.getByLabelText("Code de secours"), { target: { value: "abcd-efgh" } });
    fireEvent.click(screen.getByRole("button", { name: "Valider le code de secours" }));
    expect(onSubmit).toHaveBeenCalledWith({ backupCode: "abcd-efgh" });
  });

  it("affiche l'erreur et désactive la saisie en cas de verrouillage", () => {
    setup({ error: "locked" });
    expect(screen.getByRole("alert").textContent).toContain("Trop d'essais");
    expect((screen.getByLabelText("Chiffre 1") as HTMLInputElement).disabled).toBe(true);
  });

  it("chaque bouton a un nom accessible", () => {
    setup();
    for (const b of screen.getAllByRole("button")) {
      expect((b.getAttribute("aria-label") ?? b.textContent ?? "").length).toBeGreaterThan(0);
    }
  });

  it("le bouton Changer de compte appelle onCancel", () => {
    const { onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Revenir à la connexion" }));
    expect(onCancel).toHaveBeenCalled();
  });
});
