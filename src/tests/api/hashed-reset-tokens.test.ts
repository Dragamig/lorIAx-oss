/**
 * Item 30 / R19 (ASVS L2-7) : les jetons de réinitialisation ne sont stockés
 * que sous forme de haché SHA-256.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash } from "crypto";

const state = vi.hoisted(() => ({ inserts: [] as Record<string, unknown>[] }));

vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/db", () => {
  type FakeTx = {
    update: () => unknown;
    insert: () => unknown;
    transaction: (fn: (t: unknown) => Promise<unknown>) => Promise<unknown>;
  };
  const tx: FakeTx = {
    update: () => ({ set: () => ({ where: async () => {} }) }),
    insert: () => ({
      values: async (v: Record<string, unknown>) => {
        state.inserts.push(v);
      },
    }),
    transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
  };
  return { db: tx };
});

import { createPasswordResetLink } from "@/lib/auth/password-reset";
import { hashToken } from "@/lib/auth/token-hash";

beforeEach(() => {
  state.inserts = [];
});

describe("jetons de réinitialisation hachés", () => {
  it("ne stocke que le haché, jamais le jeton brut", async () => {
    const url = await createPasswordResetLink("user-1");
    const raw = url.split("token=")[1];
    expect(raw).toMatch(/^[0-9a-f]{64}$/);

    expect(state.inserts).toHaveLength(1);
    const row = state.inserts[0];
    expect(row.token).toBeUndefined();
    expect(row.tokenHash).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(raw);
  });

  it("hashToken est déterministe et distingue deux jetons", () => {
    expect(hashToken("a")).toBe(hashToken("a"));
    expect(hashToken("a")).not.toBe(hashToken("b"));
    expect(hashToken("a")).toMatch(/^[0-9a-f]{64}$/);
  });
});
