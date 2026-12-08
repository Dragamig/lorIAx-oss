/**
 * Contre-relecture lot 3, N-I3 : en mode adresses privées permises, un échec de
 * résolution DNS est un refus (fail closed), et la connexion est épinglée sur
 * les adresses validées. Le DNS est simulé, le validateur est réel.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ lookup: vi.fn(), fetch: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("dns", () => ({ promises: { lookup: h.lookup }, default: { promises: { lookup: h.lookup } } }));

import { safeExternalFetch, OutboundRequestError } from "@/lib/security/outbound-fetch";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", h.fetch);
  h.fetch.mockResolvedValue(new Response("ok", { status: 200 }));
});

describe("safeExternalFetch avec allowPrivateTargets", () => {
  it("échec de résolution DNS : refusé, aucune requête", async () => {
    h.lookup.mockRejectedValue(new Error("SERVFAIL"));
    await expect(
      safeExternalFetch("http://rebind.example.test/x", { allowPrivateTargets: true }),
    ).rejects.toBeInstanceOf(OutboundRequestError);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("première résolution en échec puis seconde vers 169.254.169.254 : jamais de requête", async () => {
    h.lookup
      .mockRejectedValueOnce(new Error("SERVFAIL"))
      .mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);
    await expect(
      safeExternalFetch("http://rebind.example.test/x", { allowPrivateTargets: true }),
    ).rejects.toBeInstanceOf(OutboundRequestError);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("résolution vers les métadonnées : refusée", async () => {
    h.lookup.mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);
    await expect(
      safeExternalFetch("http://meta.example.test/x", { allowPrivateTargets: true }),
    ).rejects.toBeInstanceOf(OutboundRequestError);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("adresse privée légitime : acceptée, connexion épinglée (dispatcher)", async () => {
    h.lookup.mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);
    await safeExternalFetch("http://ollama.local.test/x", { allowPrivateTargets: true });
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect((h.fetch.mock.calls[0][1] as { dispatcher?: unknown }).dispatcher).toBeDefined();
  });
});
