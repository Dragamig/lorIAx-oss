import { describe, it, expect, vi, beforeEach } from "vitest";

const authMock = vi.fn();
const headersMock = vi.fn();
const redirectMock = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
vi.mock("@/lib/auth", () => ({ auth: () => authMock() }));
vi.mock("next/headers", () => ({ headers: () => headersMock() }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirectMock(u) }));

import { redirectToLoginIfNoSession } from "@/lib/auth/require-session-page";

beforeEach(() => {
  vi.clearAllMocks();
  headersMock.mockResolvedValue(new Headers({ "x-pathname": "/fr/s/mon-espace/doc" }));
});

describe("redirectToLoginIfNoSession", () => {
  it("redirige vers la connexion avec callbackUrl quand la session serveur est invalide", async () => {
    authMock.mockResolvedValue(null);
    await expect(redirectToLoginIfNoSession("fr")).rejects.toThrow(
      "REDIRECT:/fr/login?callbackUrl=%2Ffr%2Fs%2Fmon-espace%2Fdoc",
    );
  });
  it("ne redirige pas une session valide", async () => {
    authMock.mockResolvedValue({ user: { id: "u1" } });
    await expect(redirectToLoginIfNoSession("fr")).resolves.toBeUndefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });
  it("ne redirige pas quand seul l'enrôlement MFA est requis (session présente)", async () => {
    authMock.mockResolvedValue({ user: { id: "u1", mfaEnrollRequired: true } });
    await expect(redirectToLoginIfNoSession("fr")).resolves.toBeUndefined();
  });
  it("ignore un chemin non sûr", async () => {
    authMock.mockResolvedValue(null);
    headersMock.mockResolvedValue(new Headers({ "x-pathname": "//evil.com" }));
    await expect(redirectToLoginIfNoSession("fr")).rejects.toThrow("REDIRECT:/fr/login");
  });
});
