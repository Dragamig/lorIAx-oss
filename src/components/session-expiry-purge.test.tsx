// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";

const status = { value: "loading" as string };
vi.mock("next-auth/react", () => ({ useSession: () => ({ status: status.value }) }));
const clearClientData = vi.fn(async () => {});
const hasUnsyncedWork = vi.fn(async () => false);
vi.mock("@/lib/offline/clear-client-data", () => ({
  clearClientData: () => clearClientData(),
  hasUnsyncedWork: () => hasUnsyncedWork(),
}));
const warning = vi.fn();
vi.mock("sonner", () => ({ toast: { warning: (...a: unknown[]) => warning(...a) } }));

import { SessionExpiryPurge } from "./session-expiry-purge";

const fetchMock = vi.fn();
const sessionResponse = (body: unknown, init: { status?: number } = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status: init.status ?? 200 });

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => sessionResponse(null));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  status.value = "loading";
  clearClientData.mockClear();
  hasUnsyncedWork.mockReset().mockResolvedValue(false);
  warning.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SessionExpiryPurge", () => {
  it("purge_une_seule_fois_apres_authenticated_vers_unauthenticated", async () => {
    status.value = "authenticated";
    const { rerender } = render(<SessionExpiryPurge />);
    status.value = "unauthenticated";
    rerender(<SessionExpiryPurge />);
    rerender(<SessionExpiryPurge />);
    await waitFor(() => expect(clearClientData).toHaveBeenCalledTimes(1));
    expect(warning).not.toHaveBeenCalled();
  });

  it("ne_purge_pas_un_visiteur_jamais_connecte", async () => {
    status.value = "loading";
    const { rerender } = render(<SessionExpiryPurge />);
    status.value = "unauthenticated";
    rerender(<SessionExpiryPurge />);
    await new Promise((r) => setTimeout(r, 20));
    expect(clearClientData).not.toHaveBeenCalled();
  });

  it("purge_quand_meme_et_avertit_si_travail_non_synchronise", async () => {
    hasUnsyncedWork.mockResolvedValue(true);
    status.value = "authenticated";
    const { rerender } = render(<SessionExpiryPurge />);
    status.value = "unauthenticated";
    rerender(<SessionExpiryPurge />);
    await waitFor(() => expect(clearClientData).toHaveBeenCalledTimes(1));
    expect(warning).toHaveBeenCalledTimes(1);
  });

  async function expireThenSettle() {
    status.value = "authenticated";
    const { rerender } = render(<SessionExpiryPurge />);
    status.value = "unauthenticated";
    rerender(<SessionExpiryPurge />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
  }

  it("ne_purge_pas_sur_erreur_reseau", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expireThenSettle();
    expect(clearClientData).not.toHaveBeenCalled();
  });

  it("ne_purge_pas_sur_502_pendant_un_redeploiement", async () => {
    fetchMock.mockResolvedValue(sessionResponse("Bad Gateway", { status: 502 }));
    await expireThenSettle();
    expect(clearClientData).not.toHaveBeenCalled();
  });

  it("ne_purge_pas_hors_ligne", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await expireThenSettle().catch(() => {});
    expect(clearClientData).not.toHaveBeenCalled();
  });

  it("ne_purge_pas_si_la_confirmation_renvoie_encore_une_session", async () => {
    fetchMock.mockResolvedValue(sessionResponse({ user: { id: "u1" } }));
    await expireThenSettle();
    expect(clearClientData).not.toHaveBeenCalled();
  });

  it("ne_purge_pas_sur_corps_non_json", async () => {
    fetchMock.mockResolvedValue(sessionResponse("<html>oops</html>"));
    await expireThenSettle();
    expect(clearClientData).not.toHaveBeenCalled();
  });
});
