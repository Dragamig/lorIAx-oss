/** R24 : les échecs de clé d'API sont journalisés, avec le préfixe seulement. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const auditLog = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit/log", () => ({ auditLog }));

import { auditApiKeyFailure, apiKeyPrefixForLog, __resetSecurityEventThrottleForTests } from "@/lib/audit/security-events";

const FULL = "lrx_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

beforeEach(() => {
  auditLog.mockClear();
  __resetSecurityEventThrottleForTests();
});

describe("auditApiKeyFailure", () => {
  it("écrit api_key_failed avec la raison et le préfixe, jamais la clé complète", () => {
    auditApiKeyFailure(FULL, "unknown_key", new Request("http://x/", { headers: { "x-forwarded-for": "198.51.100.4" } }));
    expect(auditLog).toHaveBeenCalledTimes(1);
    const [action, userId, details, ip, ctx] = auditLog.mock.calls[0];
    expect(action).toBe("api_key_failed");
    expect(userId).toBeNull();
    expect(details).toMatchObject({ result: "failure", reason: "unknown_key", keyPrefix: "lrx_AbCdEfGh" });
    expect(ip).toBe("198.51.100.4");
    expect(ctx).toMatchObject({ outcome: "failure", target: "api_key:lrx_AbCdEfGh" });
    expect(JSON.stringify(auditLog.mock.calls[0])).not.toContain(FULL);
  });

  it("renseigne le compte quand la clé existe", () => {
    auditApiKeyFailure(FULL, "revoked", undefined, "u1");
    expect(auditLog.mock.calls[0][1]).toBe("u1");
  });

  it("n'écrit aucun préfixe pour une valeur qui n'a pas le format d'une clé", () => {
    auditApiKeyFailure("motdepasse-colle-par-erreur", "malformed", undefined);
    expect(JSON.stringify(auditLog.mock.calls[0])).not.toContain("motdepasse");
    expect(apiKeyPrefixForLog("motdepasse")).toBeUndefined();
  });

  it("est plafonné : un flot de clés invalides ne gonfle pas le journal", () => {
    const req = new Request("http://x/", { headers: { "x-forwarded-for": "198.51.100.4" } });
    for (let i = 0; i < 300; i++) auditApiKeyFailure(FULL, "unknown_key", req);
    expect(auditLog.mock.calls.length).toBeLessThanOrEqual(5);
  });
});
