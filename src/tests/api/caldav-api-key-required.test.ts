import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const authMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/calendar/caldav-server", async (orig) => {
  const actual = await orig<typeof import("@/lib/calendar/caldav-server")>();
  return { ...actual, authenticateCalDAV: authMock };
});
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { GET } from "@/app/api/caldav/[...path]/route";
import { CalDavApiKeyRequiredError } from "@/lib/calendar/caldav-server";

describe("route CalDAV : clé d'API requise", () => {
  it("renvoie 401 api_key_required quand le compte doit utiliser une clé d'API", async () => {
    process.env.CALDAV_ENABLED = "true";
    authMock.mockRejectedValueOnce(new CalDavApiKeyRequiredError());
    const res = await GET(
      new NextRequest("http://localhost/api/caldav/principals/", { headers: { authorization: "Basic eDp5" } }),
      { params: Promise.resolve({ path: ["principals"] }) },
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("X-LorIAx-Error")).toBe("api_key_required");
    expect(res.headers.get("WWW-Authenticate")).toContain("Basic");
  });
});
