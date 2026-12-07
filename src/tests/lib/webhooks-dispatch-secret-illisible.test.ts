/**
 * Relecture 5 B2 : un secret de webhook illisible (clé de chiffrement absente
 * ou changée) ne doit ni produire de rejet non géré, ni compter comme échec du
 * destinataire, ni désactiver le webhook.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/webhooks/recipient-access", () => ({ webhookOwnerMayReceive: vi.fn(async () => true) }));

const h = vi.hoisted(() => ({
  fetch: vi.fn(),
  updateSet: vi.fn(),
  insertValues: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/crypto", () => ({
  decryptIfEncrypted: vi.fn(() => {
    throw new Error("Échec du déchiffrement : v1:deadbeef");
  }),
}));
vi.mock("@/lib/logger", () => ({
  default: { error: h.logError, warn: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
    update: vi.fn(() => ({ set: h.updateSet })),
    insert: vi.fn(() => ({ values: h.insertValues })),
  },
}));

import { db } from "@/lib/db";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatch";

const WH = {
  id: "wh-1",
  url: "https://203.0.113.10/a",
  secret: "v1:aaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:cc",
  events: ["document.created"],
  spaceId: null,
  organizationId: "org-1",
  failureCount: 0,
  active: true,
};

function chaine(lignes: unknown[]) {
  const c: Record<string, unknown> = {
    from: vi.fn(() => c),
    where: vi.fn(() => c),
    limit: vi.fn(() => c),
    then: (ok: (v: unknown[]) => void, ko?: (e: unknown) => void) =>
      Promise.resolve(lignes).then(ok, ko),
  };
  return c;
}

const rejets: unknown[] = [];
const surRejet = (e: unknown) => rejets.push(e);

beforeEach(() => {
  vi.clearAllMocks();
  rejets.length = 0;
  process.on("unhandledRejection", surRejet);
  vi.stubGlobal("fetch", h.fetch);
  h.updateSet.mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
  h.insertValues.mockResolvedValue(undefined);
  vi.mocked(db.select).mockReset();
  vi.mocked(db.select)
    .mockReturnValueOnce(chaine([{ id: "u1", email: "u@x.tld", name: "U" }]) as never)
    .mockReturnValueOnce(chaine([WH]) as never);
});

afterEach(() => {
  process.off("unhandledRejection", surRejet);
  vi.unstubAllGlobals();
});

describe("deliverWebhook : secret illisible", () => {
  it("aucun rejet non géré, livraison marquée en échec, secret absent du journal", async () => {
    await dispatchWebhookEvent(
      "document.created" as never,
      { id: "u1", email: "u@x.tld", name: "U" } as never,
      { documentId: "d1" } as never,
      "org-1",
    );
    await new Promise((r) => setTimeout(r, 20));

    expect(rejets).toEqual([]);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.insertValues).toHaveBeenCalledTimes(1);
    const ligne = h.insertValues.mock.calls[0][0] as { webhookId: string; statusCode: unknown; responseBody: string };
    expect(ligne.webhookId).toBe("wh-1");
    expect(ligne.statusCode).toBeNull();
    expect(ligne.responseBody).toMatch(/Secret illisible/);

    // Webhook ni compté en échec, ni désactivé.
    expect(h.updateSet).not.toHaveBeenCalled();

    // Journal : erreur explicite, sans le secret ni le message brut.
    expect(h.logError).toHaveBeenCalled();
    const journal = JSON.stringify(h.logError.mock.calls);
    expect(journal).not.toContain(WH.secret);
    expect(journal).not.toContain("deadbeef");
  });
});
