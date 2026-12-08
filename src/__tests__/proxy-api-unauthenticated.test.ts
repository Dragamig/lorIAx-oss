import { describe, it, expect, vi, beforeEach } from "vitest";

const tokenRef: { current: Record<string, unknown> | null } = { current: null };
vi.mock("next-auth/jwt", () => ({ getToken: vi.fn(async () => tokenRef.current) }));
vi.mock("@/lib/meet/livekit-config", () => ({ getLiveKitUrlForCsp: vi.fn(async () => "") }));
vi.mock("next-intl/middleware", () => ({ default: () => () => undefined }));
vi.mock("@/i18n/routing", () => ({ routing: {} }));

import { NextRequest } from "next/server";
import proxy, { isPublicCronPath } from "@/proxy";

describe("proxy : API sans session", () => {
  beforeEach(() => {
    tokenRef.current = null;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("répond 401 JSON à une route API, sans redirection vers /login", async () => {
    const res = await proxy(new NextRequest("http://localhost/api/documents"));
    expect(res.status).toBe(401);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.json()).toEqual({ error: "Authentification requise" });
  });

  it("redirige toujours une page vers /<locale>/login", async () => {
    const res = await proxy(new NextRequest("http://localhost/fr/documents"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/fr/login");
  });

  it("répond 403 password_reset_required à une API quand le changement de mot de passe est imposé", async () => {
    tokenRef.current = { sub: "u1", mustResetPassword: true };
    const res = await proxy(new NextRequest("http://localhost/api/documents"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "password_reset_required" });
  });

  it("laisse /api/cron/media-index au handler (CRON_SECRET), sans session", async () => {
    expect(isPublicCronPath("/api/cron/media-index")).toBe(true);
    const res = await proxy(new NextRequest("http://localhost/api/cron/media-index", { method: "POST" }));
    expect(res.status).toBe(200);
  });
});
