import { describe, it, expect, vi, beforeEach } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth/password-hash";

const state = vi.hoisted(() => ({
  row: null as unknown,
  userId: "u-1" as string | null,
  updates: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => (state.userId ? { user: { id: state.userId } } : null)),
}));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve([state.row])),
    update: vi.fn(() => self),
    set: vi.fn((v: Record<string, unknown>) => {
      state.updates.push(v);
      return self;
    }),
  };
  self.where.mockImplementation(() => Object.assign(Promise.resolve(), self));
  return { db: self };
});
vi.mock("@/lib/auth/session-store", () => ({ revokeAllUserAuthSessions: vi.fn() }));
vi.mock("@/lib/auth/revoke-sessions", () => ({ revokeUserApiKeys: vi.fn() }));
vi.mock("@/lib/audit/security-events", () => ({ auditSecurity: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { POST } from "./route";

let n = 0;
function req(body: unknown) {
  return new Request("http://localhost/api/user/password", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.9.${n}.1` },
    body: JSON.stringify(body),
  });
}

describe("POST /api/user/password", () => {
  beforeEach(async () => {
    n += 1;
    state.userId = `u-${n}`;
    state.updates = [];
    state.row = { passwordHash: await hashPassword("ancien-mdp-1") };
  });

  it("401 sans session", async () => {
    state.userId = null;
    expect((await POST(req({ currentPassword: "x", password: "y" }))).status).toBe(401);
  });

  it("403 si le mot de passe actuel est faux, rien n'est écrit", async () => {
    const res = await POST(req({ currentPassword: "faux", password: "vK9#mQ2$xL7!pR4z" }));
    expect(res.status).toBe(403);
    expect(state.updates).toHaveLength(0);
  });

  it("400 si le nouveau mot de passe est courant", async () => {
    const res = await POST(req({ currentPassword: "ancien-mdp-1", password: "password123" }));
    expect(res.status).toBe(400);
    expect(state.updates).toHaveLength(0);
  });

  it("200 : pose un haché au nouveau format vérifiable", async () => {
    const res = await POST(req({ currentPassword: "ancien-mdp-1", password: "vK9#mQ2$xL7!pR4z" }));
    expect(res.status).toBe(200);
    const hash = state.updates[0].passwordHash as string;
    expect(hash.startsWith("$sha256-bcrypt$")).toBe(true);
    expect(await verifyPassword("vK9#mQ2$xL7!pR4z", hash)).toBe(true);
  });
});
