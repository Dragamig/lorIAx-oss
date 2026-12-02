/**
 * C1 : quota du second facteur atomique (consommé avant la vérification).
 *
 * Choix : pas de session « pending ». Tant que le second facteur n'est pas
 * fourni, `authorize` lève `mfa_required` : aucun jeton n'est émis, aucune ligne
 * auth_sessions n'est créée, donc aucune route protégée n'est atteignable.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const dbState = vi.hoisted(() => ({ queue: [] as unknown[][] }));

vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    innerJoin: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve(dbState.queue.shift() ?? [])),
  };
  return { db: self };
});

const bcryptCompare = vi.hoisted(() => vi.fn(async () => true));
vi.mock("bcryptjs", () => ({ default: { compare: bcryptCompare, hash: vi.fn(async () => "hash") } }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/modules/registry.generated", () => ({ INCLUDED_MODULE_IDS: [] as string[] }));
vi.mock("next-auth", () => ({
  default: vi.fn(() => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn(), auth: vi.fn() })),
}));
vi.mock("next-auth/providers/credentials", () => ({ default: vi.fn((c: unknown) => c) }));

const mfa = vi.hoisted(() => ({
  hasVerifiedFactor: vi.fn(async () => true),
  verifySecondFactor: vi.fn(async (): Promise<{ ok: boolean; method?: string }> => ({ ok: false })),
}));
vi.mock("@/lib/auth/mfa/service", () => mfa);

const store = vi.hoisted(() => ({
  createAuthSession: vi.fn(async () => "sid-new"),
  isAuthSessionActive: vi.fn(async () => true),
  revokeAuthSession: vi.fn(),
}));
vi.mock("@/lib/auth/session-store", () => store);

import { authorizeCredentials } from "@/lib/auth";

let seq = 0;
const freshEmail = () => `mfa-${Date.now()}-${seq++}@example.test`;
const userRow = (email: string) => [
  { id: "user-1", email, name: "U", passwordHash: "$2a$12$h", avatarUrl: null, emailVerifiedAt: new Date() },
];
const ipReq = (ip: string) =>
  new Request("http://localhost/x", { headers: { "x-forwarded-for": ip } });

beforeEach(() => {
  dbState.queue = [];
  bcryptCompare.mockResolvedValue(true as never);
  mfa.hasVerifiedFactor.mockReset();
  mfa.hasVerifiedFactor.mockResolvedValue(true);
  mfa.verifySecondFactor.mockReset();
  mfa.verifySecondFactor.mockResolvedValue({ ok: false });
  store.createAuthSession.mockClear();
  process.env.AUTH_SESSION_CACHE_TTL_MS = "0";
});


describe("quota du second facteur sous rafale", () => {
  it("une rafale parallèle de codes faux ne dépasse pas le palier avant verrouillage", async () => {
    const email = freshEmail();
    for (let i = 0; i < 40; i++) dbState.queue.push(userRow(email));
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, (_, i) =>
        authorizeCredentials({ email, password: "ok", totp: String(100000 + i) }, ipReq("198.51.100.77")),
      ),
    );
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(mfa.verifySecondFactor.mock.calls.length).toBeLessThanOrEqual(5);
  });
});
