import { describe, it, expect, vi, beforeEach } from "vitest";

const tokenRef: { current: Record<string, unknown> | null } = { current: null };
vi.mock("next-auth/jwt", () => ({ getToken: vi.fn(async () => tokenRef.current) }));
vi.mock("@/lib/meet/livekit-config", () => ({ getLiveKitUrlForCsp: vi.fn(async () => "") }));
vi.mock("next-intl/middleware", () => ({ default: () => () => undefined }));
vi.mock("@/i18n/routing", () => ({ routing: {} }));

import { NextRequest } from "next/server";
import proxy from "@/proxy";

describe("proxy : enrôlement MFA obligatoire", () => {
  beforeEach(() => {
    tokenRef.current = { sub: "u1", mfaEnrollRequired: true };
  });

  it("redirige une page vers /<locale>/mfa-setup en conservant la locale", async () => {
    const res = await proxy(new NextRequest("http://localhost/en/documents"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/en/mfa-setup");
  });

  it("laisse passer la page mfa-setup elle-même", async () => {
    const res = await proxy(new NextRequest("http://localhost/fr/mfa-setup"));
    expect(res.status).toBe(200);
  });

  it("répond 403 mfa_enrollment_required à une route API et journalise", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await proxy(new NextRequest("http://localhost/api/documents"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "mfa_enrollment_required" });
    expect(warn.mock.calls.some((c) => String(c[0]).includes("mfa_enrollment_required"))).toBe(true);
    warn.mockRestore();
  });

  it("autorise /api/auth/mfa/totp/enroll", async () => {
    const res = await proxy(
      new NextRequest("http://localhost/api/auth/mfa/totp/enroll", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost" },
        body: "{}",
      }),
    );
    expect(res.status).not.toBe(403);
  });

  it("n'affecte pas un utilisateur sans obligation", async () => {
    tokenRef.current = { sub: "u2" };
    const page = await proxy(new NextRequest("http://localhost/en/documents"));
    expect(page.status).toBe(200);
    const api = await proxy(new NextRequest("http://localhost/api/documents"));
    expect(api.status).toBe(200);
  });
});
