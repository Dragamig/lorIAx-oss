import { describe, it, expect } from "vitest";
import { neutralizeLogString, redactValue, sanitizeLogString, isValidRequestId, readRequestId, REDACTED } from "../sanitize";

describe("neutralizeLogString", () => {
  it("rend visibles retours à la ligne et caractères de contrôle", () => {
    const out = neutralizeLogString("ok\n{\"level\":\"info\",\"msg\":\"faux\"}\r\u0000\u001b[31m\u2028");
    expect(out).not.toMatch(/[\n\r\u0000\u001b\u2028]/);
    expect(out).toContain("\\n");
    expect(out).toContain("\\r");
    expect(out).toContain("\\x00");
  });
  it("tronque les chaînes trop longues", () => {
    expect(neutralizeLogString("a".repeat(5000)).length).toBeLessThan(2100);
  });
});

describe("redaction des secrets", () => {
  it("remplace la valeur des clés sensibles, à toute profondeur", () => {
    const out = redactValue({
      password: "hunter2",
      user: { email: "a@b.c", apiKey: "k-123", nested: { refresh_token: "r", Authorization: "Bearer abc" } },
      headers: { cookie: "sid=1", "set-cookie": "x" },
      tokensUsed: 42,
      list: [{ secret: "s" }],
    }) as {
      password: string;
      user: { email: string; apiKey: string; nested: { refresh_token: string; Authorization: string } };
      headers: Record<string, string>;
      tokensUsed: number;
      list: { secret: string }[];
    };
    expect(out.password).toBe(REDACTED);
    expect(out.user.apiKey).toBe(REDACTED);
    expect(out.user.nested.refresh_token).toBe(REDACTED);
    expect(out.user.nested.Authorization).toBe(REDACTED);
    expect(out.headers.cookie).toBe(REDACTED);
    expect(out.headers["set-cookie"]).toBe(REDACTED);
    expect(out.list[0].secret).toBe(REDACTED);
    expect(out.tokensUsed).toBe(42);
    expect(out.user.email).toBe("a@b.c");
  });
  it("expurge les motifs de secrets dans les chaînes libres", () => {
    const jwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "abcdefghij"].join(".");
    const s = sanitizeLogString(
      `Authorization: Bearer abcdef1234567890 jwt=${jwt} https://x.test/cb?token=SUPERSECRET&a=1 postgres://u:motdepasse@db:5432/x`,
    );
    expect(s).not.toContain("abcdef1234567890");
    expect(s).not.toContain(jwt);
    expect(s).not.toContain("SUPERSECRET");
    expect(s).not.toContain("motdepasse");
    expect(s).toContain("a=1");
  });
  it("gère cycles, erreurs et profondeur", () => {
    const a: Record<string, unknown> = { n: 1 };
    a.self = a;
    expect((redactValue(a) as { self: unknown }).self).toBe("[Circular]");
    const e = redactValue(new Error("boom\nforgé token=abc12345")) as { message: string };
    expect(e.message).not.toMatch(/\n/);
    expect(e.message).not.toContain("abc12345");
  });
});

describe("identifiant de requête", () => {
  it("n'accepte que des valeurs saines", () => {
    expect(isValidRequestId("3f2b1c9e-aaaa-bbbb-cccc-123456789abc")).toBe(true);
    expect(isValidRequestId("x\ny")).toBe(false);
    expect(isValidRequestId("court")).toBe(false);
    expect(isValidRequestId('a"b{}aaaaaaaa')).toBe(false);
    expect(readRequestId({ headers: new Headers({ "x-request-id": "abcdefgh-12" }) })).toBe("abcdefgh-12");
    expect(readRequestId({ headers: new Headers({ "x-request-id": "bad id!!!!!" }) })).toBeUndefined();
  });
});

describe("redaction des secrets : cas limites (relecture 6, I1)", () => {
  it.each([
    "passwordHash", "passwordConfirm", "pwd", "accessKey", "encryptionKey", "mfaSeed",
    "ENCRYPTION_KEY", "privateKeyPem", "mfaSecret", "smtpPass", "newPassword",
  ])("masque la clé %s", (key) => {
    const out = redactValue({ [key]: "valeur-sensible" }) as Record<string, unknown>;
    expect(out[key]).toBe(REDACTED);
  });
  it.each(["passwordPolicy", "passwordChangedAt", "bypassCache", "passed", "mfaEnabled", "virusName", "tokensUsed"])(
    "ne masque pas la clé %s",
    (key) => {
      const out = redactValue({ [key]: "ok" }) as Record<string, unknown>;
      expect(out[key]).toBe("ok");
    },
  );
  it("masque un mot de passe en JSON dans une chaîne", () => {
    const out = sanitizeLogString('insert failed {"password":"hunter2xx","email":"a@b.c"}');
    expect(out).not.toContain("hunter2xx");
    expect(out).toContain("a@b.c");
  });
  it("masque une valeur entre guillemets avec espace", () => {
    expect(sanitizeLogString('secret="abc def" suite')).not.toContain("abc def");
    expect(sanitizeLogString("password='abc def' suite")).not.toContain("abc def");
  });
  it("masque ENCRYPTION_KEY, clé AWS, PEM et Cookie", () => {
    expect(sanitizeLogString("ENCRYPTION_KEY=abcdef123456")).not.toContain("abcdef123456");
    expect(sanitizeLogString("clé AKIAABCDEFGHIJKLMNOP ici")).not.toContain("AKIAABCDEFGHIJKLMNOP");
    const pem = sanitizeLogString(["x -----BEGIN PRIV", "ATE KEY-----\nMIIEvQIBADANBg\n-----END PRIV", "ATE KEY----- y"].join(""));
    expect(pem).not.toContain("MIIEvQIBADANBg");
    expect(sanitizeLogString("Cookie: sid=abc123; theme=dark\nsuite")).not.toContain("abc123");
  });
});
