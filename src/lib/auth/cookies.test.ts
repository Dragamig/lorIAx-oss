import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cookieSecure,
  sessionCookieName,
  sessionCookieOptions,
} from "./cookies";

afterEach(() => vi.unstubAllEnvs());

function env(url: string | undefined, domain?: string) {
  vi.stubEnv("NEXTAUTH_URL", url ?? "");
  vi.stubEnv("NEXTAUTH_COOKIE_DOMAIN", domain ?? "");
}

describe("cookies de session (ASVS V3.3.1, V3.3.3)", () => {
  it("https mono-domaine : préfixe __Host-, Secure, sans Domain", () => {
    env("https://app.example.org");
    expect(sessionCookieName()).toBe("__Host-next-auth.session-token");
    expect(cookieSecure()).toBe(true);
    const o = sessionCookieOptions();
    expect(o.secure).toBe(true);
    expect(o.path).toBe("/");
    expect(o.domain).toBeUndefined();
    expect(o.httpOnly).toBe(true);
    expect(o.sameSite).toBe("lax");
  });

  it("https avec domaine partagé : __Secure- et Domain conservé", () => {
    env("https://app.example.org", ".example.org");
    expect(sessionCookieName()).toBe("__Secure-next-auth.session-token");
    expect(sessionCookieOptions().domain).toBe(".example.org");
    expect(cookieSecure()).toBe(true);
  });

  it("http (dev local) : ni préfixe ni Secure, même en NODE_ENV=production", () => {
    vi.stubEnv("NODE_ENV", "production");
    env("http://localhost:3000");
    expect(sessionCookieName()).toBe("next-auth.session-token");
    expect(cookieSecure()).toBe(false);
    expect(sessionCookieOptions().secure).toBe(false);
  });

  it("NEXTAUTH_URL absent ou invalide : traité comme http", () => {
    env(undefined);
    expect(cookieSecure()).toBe(false);
    env("pas une url");
    expect(sessionCookieName()).toBe("next-auth.session-token");
  });
});

describe("V3.3.3 : __Host- impossible avec un domaine partagé (A8)", () => {
  it("le préfixe __Host- n'est jamais combiné à un attribut Domain (le navigateur rejetterait le cookie)", () => {
    for (const domain of [undefined, ".example.org", "example.org"]) {
      env("https://app.example.org", domain);
      const hostPrefixed = sessionCookieName().startsWith("__Host-");
      expect(hostPrefixed).toBe(domain === undefined);
      if (hostPrefixed) expect(sessionCookieOptions().domain).toBeUndefined();
      else expect(sessionCookieName().startsWith("__Secure-")).toBe(true);
    }
  });
});
