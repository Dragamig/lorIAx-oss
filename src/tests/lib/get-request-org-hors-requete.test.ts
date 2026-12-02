import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const { resolveRequestOrg } = vi.hoisted(() => ({ resolveRequestOrg: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => {
    throw new Error("`headers` was called outside a request scope");
  },
}));
vi.mock("@/lib/org/resolve-request-org", () => ({ resolveRequestOrg }));

import { getRequestOrgId } from "@/lib/org/get-request-org";

describe("getRequestOrgId hors contexte de requête (WebSocket)", () => {
  it("rend null sans lever et sans résoudre d'organisation (fail-closed)", async () => {
    await expect(getRequestOrgId({ id: "u1", globalRole: "admin" })).resolves.toBeNull();
    expect(resolveRequestOrg).not.toHaveBeenCalled();
  });

  it("getSpacePermission (voie canAccessChannel) n'appelle pas getRequestOrgId", () => {
    const src = readFileSync(
      path.resolve(__dirname, "../../lib/auth/check-access.ts"),
      "utf8"
    );
    const start = src.indexOf("export async function getSpacePermission");
    const end = src.indexOf("\nexport ", start + 10);
    expect(start).toBeGreaterThan(-1);
    expect(src.slice(start, end)).not.toContain("getRequestOrgId");
  });
});
