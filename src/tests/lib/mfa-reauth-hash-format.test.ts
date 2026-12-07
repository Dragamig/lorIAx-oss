/**
 * La ré-authentification MFA accepte le nouveau format `$sha256-bcrypt$`
 * comme un ancien bcrypt pur (hachage réel, pas de mock du module).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";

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
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { verifyReauth } from "@/lib/auth/mfa/reauth";
import { hashPassword } from "@/lib/auth/password-hash";

let n = 0;
beforeEach(() => {
  n++;
});

describe("ré-auth MFA et formats de haché", () => {
  it("accepte un haché au nouveau format", async () => {
    const hash = await hashPassword("Mot-de-passe-1");
    expect(hash.startsWith("$sha256-bcrypt$")).toBe(true);
    dbState.queue = [[{ passwordHash: hash }]];
    expect(await verifyReauth(`fmt-new-${n}`, "Mot-de-passe-1")).toBe(true);
    dbState.queue = [[{ passwordHash: hash }]];
    expect(await verifyReauth(`fmt-new-${n}`, "faux")).toBe(false);
  });
  it("accepte un ancien bcrypt pur", async () => {
    const hash = await bcrypt.hash("Ancien-mdp-1", 4);
    dbState.queue = [[{ passwordHash: hash }]];
    expect(await verifyReauth(`fmt-old-${n}`, "Ancien-mdp-1")).toBe(true);
    dbState.queue = [[{ passwordHash: hash }]];
    expect(await verifyReauth(`fmt-old-${n}`, "faux")).toBe(false);
  });
});
