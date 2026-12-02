import { describe, it, expect, vi } from "vitest";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn(async () => null) }));
vi.mock("@/lib/meet/livekit-config", () => ({ getLiveKitUrlForCsp: vi.fn(async () => "") }));
vi.mock("next-intl/middleware", () => ({ default: () => () => undefined }));
vi.mock("@/i18n/routing", () => ({ routing: {} }));

import { NextRequest } from "next/server";
import proxy from "@/proxy";

function post(path: string) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: "csrfToken=x",
  });
}

describe("déconnexion : Clear-Site-Data (ASVS V3.3 / item 12)", () => {
  it("POST /api/auth/signout demande la purge du cache et du stockage", async () => {
    const res = await proxy(post("/api/auth/signout"));
    expect(res.headers.get("clear-site-data")).toBe('"cache", "storage"');
  });
  it("les autres routes ne l'envoient pas", async () => {
    const res = await proxy(post("/api/auth/session"));
    expect(res.headers.get("clear-site-data")).toBeNull();
  });
});
