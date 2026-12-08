import { afterEach, describe, expect, it, vi } from "vitest";
import { clientIpFromHeaders } from "./client-ip";

const h = (xff?: string) => new Headers(xff ? { "x-forwarded-for": xff } : {});

describe("clientIpFromHeaders (item 17, V4.1.3)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("un proxy de confiance : prend l'entree la plus a droite", () => {
    vi.stubEnv("TRUSTED_PROXY_COUNT", "1");
    expect(clientIpFromHeaders(h("198.51.100.6, 203.0.113.4"))).toBe("203.0.113.4");
  });

  it("deux proxys : entree a la position 2 depuis la droite", () => {
    vi.stubEnv("TRUSTED_PROXY_COUNT", "2");
    expect(clientIpFromHeaders(h("198.51.100.6, 203.0.113.4, 10.0.0.1"))).toBe("203.0.113.4");
  });

  it("en-tete plus court que TRUSTED_PROXY_COUNT : null, jamais l'entree de gauche", () => {
    vi.stubEnv("TRUSTED_PROXY_COUNT", "2");
    expect(clientIpFromHeaders(h("198.51.100.6"))).toBeNull();
  });

  it("en-tete absent : null", () => {
    expect(clientIpFromHeaders(h())).toBeNull();
  });

  it("defaut sur 1 si la variable est absente ou invalide", () => {
    vi.stubEnv("TRUSTED_PROXY_COUNT", "abc");
    expect(clientIpFromHeaders(h("198.51.100.6, 203.0.113.4"))).toBe("203.0.113.4");
  });
});
