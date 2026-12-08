import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";

const state = vi.hoisted(() => ({ row: null as unknown, userId: "u-1" }));

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => ({ user: { id: state.userId } })),
}));
vi.mock("@/lib/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    select: vi.fn(() => self),
    from: vi.fn(() => self),
    where: vi.fn(() => self),
    limit: vi.fn(() => Promise.resolve([state.row])),
    update: vi.fn(() => self),
    set: vi.fn(() => self),
  };
  self.where.mockImplementation(() => Object.assign(Promise.resolve(), self));
  return { db: self };
});
vi.mock("@/lib/auth/session-store", () => ({ revokeAllUserAuthSessions: vi.fn() }));
vi.mock("@/lib/auth/revoke-sessions", () => ({ revokeUserApiKeys: vi.fn() }));
const auditSecurity = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit/security-events", () => ({ auditSecurity }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { POST } from "./route";

let n = 0;
function req(currentPassword: string, ip: string) {
  return new Request("http://localhost/api/auth/force-reset-password", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ password: "vK9#mQ2$xL7!pR4z", currentPassword }),
  });
}

describe("force-reset-password : quota sur le mot de passe actuel", () => {
  beforeEach(async () => {
    n += 1;
    state.userId = `u-${n}`;
    state.row = { passwordHash: await bcrypt.hash("ancien-mdp-1", 4), mustResetPassword: true };
    auditSecurity.mockClear();
  });

  it("répond 429 générique après 5 échecs, même avec le bon mot de passe", async () => {
    const ip = `10.1.${n}.1`;
    for (let i = 0; i < 5; i++) {
      expect((await POST(req("faux", ip))).status).toBe(403);
    }
    const res = await POST(req("ancien-mdp-1", ip));
    expect(res.status).toBe(429);
    expect(auditSecurity).toHaveBeenCalledWith(
      "login_rate_limited",
      expect.objectContaining({ result: "denied" }),
    );
  });

  it("ne bloque pas un succès sous le seuil", async () => {
    const ip = `10.2.${n}.1`;
    for (let i = 0; i < 4; i++) await POST(req("faux", ip));
    expect((await POST(req("ancien-mdp-1", ip))).status).toBe(200);
  });
});
