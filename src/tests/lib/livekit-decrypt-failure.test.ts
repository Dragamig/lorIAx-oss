/**
 * M4 : un secret LiveKit illisible est journalisé (sans la valeur) au lieu d'être
 * avalé en silence ; l'URL et l'état stockés ne sont pas écartés.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  stored: {} as Record<string, unknown>,
  error: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  type Chain = { from: () => Chain; where: () => Chain; limit: () => Promise<unknown[]> };
  const chain: Chain = {
    from: () => chain,
    where: () => chain,
    limit: async () => [{ key: "livekit", value: h.stored }],
  };
  return { db: { select: () => chain } };
});
vi.mock("@/lib/logger", () => ({ default: { error: h.error, warn: h.warn, info: vi.fn(), debug: vi.fn() } }));

import { getLiveKitConfig } from "@/lib/meet/livekit-config";
import { encrypt } from "@/lib/crypto";
import { settingSecretContext } from "@/lib/crypto-format";

beforeEach(() => {
  h.error.mockClear();
  h.warn.mockClear();
  delete process.env.LIVEKIT_API_KEY;
  delete process.env.LIVEKIT_API_SECRET;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});

describe("getLiveKitConfig : secret illisible", () => {
  it("journalise l'erreur sans le secret et garde l'URL et l'état stockés", async () => {
    const cipher = encrypt("api-key-super-secrete", settingSecretContext("livekit", "livekitApiKey"));
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64"); // clé changée sans précédente
    h.stored = {
      livekitEnabled: true,
      livekitUrl: "wss://lk.example",
      livekitApiKey: cipher,
      livekitApiSecret: "secret-en-clair",
    };
    const cfg = await getLiveKitConfig();
    expect(cfg.livekitEnabled).toBe(true);
    expect(cfg.livekitUrl).toBe("wss://lk.example");
    expect(cfg.livekitApiKey).toBeUndefined();
    expect(cfg.livekitApiSecret).toBe("secret-en-clair");
    expect(h.error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(h.error.mock.calls);
    expect(logged).toContain("livekitApiKey");
    expect(logged).not.toContain(cipher);
    expect(logged).not.toContain("api-key-super-secrete");
  });
});
