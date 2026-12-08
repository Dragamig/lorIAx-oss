/**
 * Item 50 (ASVS L2-7) : consommation atomique du jeton de réinitialisation et
 * invalidation des jetons précédents à l'émission.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { getTableName } from "drizzle-orm";

const state = vi.hoisted(() => ({
  token: { id: "t1", userId: "user-1", usedAt: null as Date | null, expired: false },
  tokenWheres: [] as string[],
  passwordWrites: 0,
  ops: [] as { table: string; kind: string; where?: string }[],
}));

vi.mock("@/lib/auth/revoke-sessions", () => ({
  revokeUserSessions: vi.fn(async () => {}),
  revokeUserApiKeys: vi.fn(async () => {}),
}));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async () => "h"), compare: vi.fn() } }));
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("@/lib/db", async () => {
  const { PgDialect: D } = await import("drizzle-orm/pg-core");
  const { getTableName: name } = await import("drizzle-orm");
  const dialect = new D();
  type FakeFn = (...args: never[]) => unknown;
  const tx: Record<string, FakeFn> = {
    select: () => tx,
    from: () => tx,
    limit: async () => (state.token.usedAt ? [] : [state.token]),
    where: () => tx,
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: (cond: unknown) => {
          const t = name(table as never);
          const sql = dialect.sqlToQuery(cond as never).sql;
          state.ops.push({ table: t, kind: "update", where: sql });
          if (t === "users" && "passwordHash" in values) state.passwordWrites += 1;
          const p = Object.assign(Promise.resolve(), {
            returning: async () => {
              state.tokenWheres.push(sql);
              // Équivalent de l'UPDATE conditionnel : une seule gagnante.
              if (state.token.usedAt || state.token.expired) return [];
              state.token.usedAt = new Date();
              return [{ id: state.token.id }];
            },
          });
          return p;
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: async () => {
        state.ops.push({ table: name(table as never), kind: "insert" });
      },
    }),
    transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
  };
  return { db: tx };
});

import { POST } from "@/app/api/auth/reset-password/route";
import { createPasswordResetLink } from "@/lib/auth/password-reset";

void PgDialect;
void getTableName;

let n = 0;
const req = () => {
  n += 1;
  return new Request("http://localhost/api/auth/reset-password", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.50.${n % 250}.${Math.floor(n / 250) + 1}` },
    body: JSON.stringify({ token: `jeton-atomique-${n}`, password: "motdepasse-long-1" }),
  });
};

beforeEach(() => {
  state.token = { id: "t1", userId: "user-1", usedAt: null, expired: false };
  state.tokenWheres = [];
  state.passwordWrites = 0;
  state.ops = [];
});

describe("reset-password : consommation atomique", () => {
  it("deux consommations concurrentes : une seule aboutit, l'autre reçoit 400", async () => {
    const [a, b] = await Promise.all([POST(req()), POST(req())]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
    expect(state.passwordWrites).toBe(1);
  });

  it("le UPDATE du jeton est conditionné à used_at NULL et expires_at", async () => {
    await POST(req());
    expect(state.tokenWheres[0]).toMatch(/"used_at" is null/);
    expect(state.tokenWheres[0]).toMatch(/"expires_at" >/);
    expect(state.tokenWheres[0]).toMatch(/"token_hash" =/);
    // Repli de la fenêtre de déploiement : jeton clair émis par l'ancien runtime.
    expect(state.tokenWheres[0]).toMatch(/"token" =/);
  });

  it("jeton déjà consommé : 400 générique, aucun changement de mot de passe", async () => {
    state.token.usedAt = new Date();
    const res = await POST(req());
    expect(res.status).toBe(400);
    expect(state.passwordWrites).toBe(0);
  });

  it("jeton expiré entre lecture et consommation : 400, mot de passe inchangé", async () => {
    state.token.expired = true;
    const res = await POST(req());
    expect(res.status).toBe(400);
    expect(state.passwordWrites).toBe(0);
  });
});

describe("createPasswordResetLink : invalidation à l'émission", () => {
  it("invalide les jetons non consommés du même utilisateur avant d'insérer", async () => {
    await createPasswordResetLink("user-9");
    const [first, second] = state.ops;
    expect(first.kind).toBe("update");
    expect(first.table).toBe("password_reset_tokens");
    expect(first.where).toMatch(/"user_id" =/);
    expect(first.where).toMatch(/"used_at" is null/);
    expect(second).toMatchObject({ kind: "insert", table: "password_reset_tokens" });
  });
});
