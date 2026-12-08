import { describe, it, expect, vi, beforeEach } from "vitest";

const updated = vi.hoisted(() => [] as { table: unknown; values: Record<string, unknown> }[]);

vi.mock("@/lib/db", () => ({
  db: {
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => {
        updated.push({ table, values });
        return { where: async () => undefined };
      },
    }),
  },
}));
vi.mock("@/lib/auth", () => ({ clearAuthUserStateCache: vi.fn() }));
vi.mock("@/lib/auth/session-store", () => ({ revokeAllUserAuthSessions: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/security-events", () => ({ auditSecurity: vi.fn() }));

import { revokeUserSessions } from "@/lib/auth/revoke-sessions";
import { apiKeys, users } from "@/lib/db/schema";

beforeEach(() => {
  updated.length = 0;
});

describe("revokeUserSessions", () => {
  it("borne les jetons ET marque les clés d'API révoquées (liste et plafond cohérents)", async () => {
    await revokeUserSessions("u1");
    const onUsers = updated.find((u) => u.table === users);
    const onKeys = updated.find((u) => u.table === apiKeys);
    expect(onUsers?.values.tokenInvalidatedAt).toBeInstanceOf(Date);
    expect(onKeys?.values.revokedAt).toBeInstanceOf(Date);
  });
});
