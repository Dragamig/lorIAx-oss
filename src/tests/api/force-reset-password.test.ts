/**
 * ASVS V6.2.3 : force-reset-password n'est utilisable que pour un compte
 * mustResetPassword=true et exige le mot de passe actuel.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  updates: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/auth/revoke-sessions", () => ({ revokeUserApiKeys: vi.fn() }));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve(state.rows)),
    update: vi.fn(() => self),
    set: vi.fn((v: Record<string, unknown>) => {
      state.updates.push(v);
      return self;
    }),
  };
  return { db: self };
});
vi.mock("bcryptjs", () => ({
  default: { hash: vi.fn(async () => "$2a$12$nouveau"), compare: vi.fn() },
}));

import bcrypt from "bcryptjs";
import { POST } from "@/app/api/auth/force-reset-password/route";

function req(body: unknown) {
  return new Request("http://x/api/auth/force-reset-password", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("force-reset-password", () => {
  beforeEach(() => {
    state.rows = [{ passwordHash: "$2a$12$ancien", mustResetPassword: true }];
    state.updates = [];
    vi.mocked(bcrypt.compare).mockReset();
  });

  it("refuse si mustResetPassword=false", async () => {
    state.rows = [{ passwordHash: "$2a$12$ancien", mustResetPassword: false }];
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never);
    const res = await POST(req({ currentPassword: "ancienmdp1", password: "nouveaumdp1234" }));
    expect(res.status).toBe(403);
    expect(state.updates).toHaveLength(0);
  });

  it("refuse si le mot de passe actuel est faux", async () => {
    vi.mocked(bcrypt.compare).mockResolvedValue(false as never);
    const res = await POST(req({ currentPassword: "faux", password: "nouveaumdp1234" }));
    expect(res.status).toBe(403);
    expect(state.updates).toHaveLength(0);
  });

  it("refuse si le mot de passe actuel est absent", async () => {
    const res = await POST(req({ password: "nouveaumdp1234" }));
    expect(res.status).toBe(400);
    expect(state.updates).toHaveLength(0);
  });

  it("refuse un nouveau mot de passe identique à l'ancien", async () => {
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never);
    const res = await POST(req({ currentPassword: "memeMdp123456", password: "memeMdp123456" }));
    expect(res.status).toBe(400);
    expect(state.updates).toHaveLength(0);
  });

  it("cas nominal : met à jour et passe mustResetPassword à false", async () => {
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never);
    const res = await POST(req({ currentPassword: "ancienmdp1", password: "nouveaumdp1234" }));
    expect(res.status).toBe(200);
    expect(state.updates[0]).toMatchObject({ passwordHash: "$sha256-bcrypt$$2a$12$nouveau", mustResetPassword: false });
  });
});
