// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/i18n/routing", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={href} className={className}>{children}</a>
  ),
}));

import LoginPage from "./page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("page de connexion : lien Mot de passe oublié", () => {
  it("se place sous le champ mot de passe, lien réel vers la page dédiée", () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ open: false }) })));
    render(<LoginPage />);
    const input = document.getElementById("password") as HTMLElement;
    const link = screen.getByText("forgotPassword").closest("a") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/forgot-password");
    expect(input.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
