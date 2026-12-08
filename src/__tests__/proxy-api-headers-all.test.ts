import { describe, it, expect, vi } from "vitest";

vi.hoisted(() => {
  process.env.WS_URL = "ws://collab.example.org";
});
vi.mock("next-auth/jwt", () => ({ getToken: vi.fn(async () => null) }));
vi.mock("@/lib/meet/livekit-config", () => ({ getLiveKitUrlForCsp: vi.fn(async () => "") }));
vi.mock("next-intl/middleware", () => ({ default: () => () => undefined }));
vi.mock("@/i18n/routing", () => ({ routing: {} }));

import { NextRequest } from "next/server";
import proxy, { buildCsp } from "@/proxy";
import nextConfig from "../../next.config";

const directive = (csp: string, name: string) =>
  csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(name + " "))!;

describe("en-têtes de sécurité sur toutes les réponses d'API (item 21)", () => {
  for (const path of ["/api/health", "/api/ping", "/api/v1/documents", "/api/caldav/u/cal", "/.well-known/caldav"]) {
    it(`${path} : CSP verrouillée et nosniff`, async () => {
      const res = await proxy(new NextRequest(`http://localhost:3000${path}`));
      expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
      expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    });
  }
});

describe("connect-src en production", () => {
  it("n'a ni ws:// ni http:// (LiveKit et WS_URL en wss/https)", () => {
    const c = directive(buildCsp("n", "ws://lk.example.org", true), "connect-src");
    expect(c).not.toMatch(/(^|\s)(ws|http):\/\/lk\.example\.org/);
    expect(c).toContain("wss://lk.example.org");
    expect(c).toContain("wss://collab.example.org");
    expect(c).not.toContain("ws://collab.example.org");
  });
  it("garde ws:// et http:// hors production", () => {
    const c = directive(buildCsp("n", "ws://lk.example.org", false), "connect-src");
    expect(c).toContain("ws://lk.example.org");
  });
});

describe("connect-src selon le protocole réel de NEXTAUTH_URL (A5)", () => {
  const withUrl = (url: string, fn: () => void) => {
    const prev = process.env.NEXTAUTH_URL;
    process.env.NEXTAUTH_URL = url;
    try {
      fn();
    } finally {
      if (prev === undefined) delete process.env.NEXTAUTH_URL;
      else process.env.NEXTAUTH_URL = prev;
    }
  };
  it("instance https : ws promu en wss, pas de ws://", () => {
    withUrl("https://app.example.org", () => {
      const c = directive(buildCsp("n", "ws://lk.example.org"), "connect-src");
      expect(c).not.toMatch(/(^|\s)ws:\/\/lk\.example\.org/);
      expect(c).toContain("wss://collab.example.org");
    });
  });
  it("instance OSS en http (NODE_ENV=production) : ws:// et http:// restent autorisés", () => {
    withUrl("http://localhost:3000", () => {
      const c = directive(buildCsp("n", "ws://lk.example.org"), "connect-src");
      expect(c).toContain("ws://lk.example.org");
      expect(c).toContain("http://lk.example.org");
      expect(c).toContain("ws://collab.example.org");
    });
  });
});

describe("CSP de repli statique (next.config)", () => {
  it("couvre les ressources statiques hors proxy", async () => {
    const rules = await nextConfig.headers!();
    const rule = rules.find((r) => r.source === "/_next/static/:path*" && r.headers.some((h) => h.key === "Content-Security-Policy"));
    expect(rule).toBeTruthy();
    expect(rule!.headers.find((h) => h.key === "Content-Security-Policy")!.value).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});
