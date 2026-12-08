/**
 * Item 37 : la réinitialisation applique la politique de mot de passe avec le
 * contexte (e-mail, nom) du compte désigné par le jeton.
 */
import { describe, it, expect, vi } from "vitest";

const state = vi.hoisted(() => ({ account: { email: "jeanne.dupont@example.test", name: "Jeanne Dupont" }, wrote: 0 }));

vi.mock("@/lib/auth/revoke-sessions", () => ({
  revokeUserSessions: vi.fn(async () => {}),
  revokeUserApiKeys: vi.fn(async () => {}),
}));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async () => "h"), compare: vi.fn() } }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/db", async () => {
  const { users: usersTable } = await import("@/lib/db/schema");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tx: any = { table: undefined };
  tx.select = () => tx;
  tx.from = (t: unknown) => {
    tx.table = t;
    return tx;
  };
  tx.where = () => tx;
  tx.limit = async () => (tx.table === usersTable ? [state.account] : [{ id: "t1", userId: "user-1" }]);
  tx.update = () => ({
    set: () => ({
      where: () => Object.assign(Promise.resolve(), { returning: async () => { state.wrote += 1; return [{ id: "t1" }]; } }),
    }),
  });
  tx.insert = () => ({ values: async () => {} });
  tx.transaction = async (fn: (t: unknown) => Promise<unknown>) => fn(tx);
  return { db: tx };
});

import { POST } from "@/app/api/auth/reset-password/route";

let n = 0;
const call = (password: string) => {
  n += 1;
  return POST(
    new Request("http://localhost/api/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `10.77.${n}.1` },
      body: JSON.stringify({ token: `jeton-contexte-${n}`, password }),
    }) as never
  );
};

describe("reset-password : contexte de la politique", () => {
  it("refuse un mot de passe contenant la partie locale de l'e-mail du compte", async () => {
    const res = await call("jeanne.dupont-2026-x");
    expect(res.status).toBe(400);
    expect(state.wrote).toBe(0);
  });
  it("accepte un mot de passe sans lien avec le compte", async () => {
    const res = await call("cheval-agrafe-lune-42");
    expect(res.status).toBe(200);
  });
});
