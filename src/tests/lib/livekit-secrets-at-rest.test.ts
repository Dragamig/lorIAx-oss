/**
 * Item 30 : les champs LiveKit sont chiffrés au repos ; la lecture accepte
 * aussi le clair d'avant conversion.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ stored: {} as Record<string, unknown> }));

vi.mock("@/lib/db", () => {
  type Chain = { from: () => Chain; where: () => Chain; limit: () => Promise<unknown[]> };
  const chain: Chain = {
    from: () => chain,
    where: () => chain,
    limit: async () => [{ key: "livekit", value: h.stored }],
  };
  return { db: { select: () => chain } };
});

import { getLiveKitConfig } from "@/lib/meet/livekit-config";
import { encrypt } from "@/lib/crypto";
import { settingSecretContext } from "@/lib/crypto-format";

beforeEach(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});

describe("getLiveKitConfig", () => {
  it("déchiffre clé et secret stockés au format v1", async () => {
    h.stored = {
      livekitEnabled: true,
      livekitUrl: "wss://lk.example",
      livekitApiKey: encrypt("api-key", settingSecretContext("livekit", "livekitApiKey")),
      livekitApiSecret: encrypt("api-secret", settingSecretContext("livekit", "livekitApiSecret")),
    };
    const cfg = await getLiveKitConfig();
    expect(cfg.livekitApiKey).toBe("api-key");
    expect(cfg.livekitApiSecret).toBe("api-secret");
  });

  it("lit encore les valeurs en clair non converties", async () => {
    h.stored = { livekitEnabled: true, livekitApiKey: "k", livekitApiSecret: "s" };
    const cfg = await getLiveKitConfig();
    expect(cfg.livekitApiKey).toBe("k");
    expect(cfg.livekitApiSecret).toBe("s");
  });
});
