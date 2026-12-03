/**
 * C5 : un compte sans mot de passe local (LDAP) doit prouver une connexion
 * récente avant une action MFA, un cookie volé ne suffit plus.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const dbState = vi.hoisted(() => ({ queue: [] as unknown[][] }));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve(dbState.queue.shift() ?? [])),
  };
  return { db: self };
});
vi.mock("bcryptjs", () => ({ default: { compare: vi.fn(async () => true) } }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { verifyReauth, REAUTH_MAX_AGE_MS } from "@/lib/auth/mfa/reauth";

let n = 0;
beforeEach(() => {
  dbState.queue = [[{ passwordHash: null }]];
  n++;
});

describe("ré-authentification d'un compte LDAP", () => {
  it("accepte une connexion récente", async () => {
    expect(await verifyReauth(`ldap-${n}`, undefined, Date.now() - 60_000)).toBe(true);
  });
  it("refuse une connexion plus ancienne que la fenêtre", async () => {
    expect(await verifyReauth(`ldap-${n}`, undefined, Date.now() - REAUTH_MAX_AGE_MS - 1000)).toBe(false);
  });
  it("refuse quand l'instant de connexion est inconnu", async () => {
    expect(await verifyReauth(`ldap-${n}`, undefined, undefined)).toBe(false);
  });
});

describe("ré-authentification d'un compte local", () => {
  beforeEach(() => {
    dbState.queue = [[{ passwordHash: "$2a$hash" }]];
  });
  it("refuse sans mot de passe, même avec une connexion récente", async () => {
    expect(await verifyReauth(`local-${n}`, undefined, Date.now() - 1000)).toBe(false);
    dbState.queue = [[{ passwordHash: "$2a$hash" }]];
    expect(await verifyReauth(`local-${n}`, "", Date.now() - 1000)).toBe(false);
  });
});
