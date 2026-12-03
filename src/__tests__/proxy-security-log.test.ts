import { describe, it, expect, vi } from "vitest";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn(async () => null) }));
vi.mock("@/lib/meet/livekit-config", () => ({ getLiveKitUrlForCsp: vi.fn(async () => "") }));
vi.mock("next-intl/middleware", () => ({ default: () => () => undefined }));
vi.mock("@/i18n/routing", () => ({ routing: {} }));

import { NextRequest } from "next/server";
import proxy from "@/proxy";

describe("refus du contrôle d'origine : journal de sécurité du proxy", () => {
  it("écrit une ligne JSON access_denied sans en-tête sensible", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const req = new NextRequest("http://localhost/api/documents", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
        "content-type": "application/json",
        cookie: "next-auth.session-token=SECRET",
        "user-agent": "ua-test",
      },
      body: "{}",
    });
    const res = await proxy(req);
    expect(res.status).toBe(403);
    const line = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes("access_denied"));
    expect(line).toBeDefined();
    expect(JSON.parse(line!)).toMatchObject({ type: "security", event: "access_denied", path: "/api/documents", guard: "write-origin" });
    expect(line).not.toContain("SECRET");
    warn.mockRestore();
  });
});
