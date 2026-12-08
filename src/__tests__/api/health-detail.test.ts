import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/db", () => ({ db: { execute: vi.fn().mockResolvedValue([]) } }));
vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class { send = vi.fn().mockResolvedValue({}); },
  HeadBucketCommand: class {},
}));

import { GET } from "@/app/api/health/route";

function req(token?: string) {
  return { headers: new Headers(token ? { "x-health-token": token } : {}) } as never;
}

describe("/api/health (ASVS 42)", () => {
  beforeEach(() => {
    process.env.S3_ENDPOINT = "s3";
    process.env.S3_PORT = "3900";
    process.env.APP_VERSION = "app-v9.9.9";
  });
  afterEach(() => {
    delete process.env.HEALTH_DETAIL_TOKEN;
  });

  it("sans jeton configuré : seulement status et version", async () => {
    const res = await GET(req("x"));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ status: "healthy", version: "app-v9.9.9" });
  });

  it("jeton configuré mais absent ou faux : pas de détail", async () => {
    process.env.HEALTH_DETAIL_TOKEN = "secret";
    expect((await (await GET(req())).json()).checks).toBeUndefined();
    expect((await (await GET(req("faux"))).json()).checks).toBeUndefined();
  });

  it("bon jeton : détail servi, version conservée", async () => {
    process.env.HEALTH_DETAIL_TOKEN = "secret";
    const body = await (await GET(req("secret"))).json();
    expect(body.version).toBe("app-v9.9.9");
    expect(body.checks.database.status).toBe("ok");
  });
});
