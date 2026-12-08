/** R24 : `resolveApiKey` signale chaque cause de refus au rappel fourni. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const rows = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock("@/lib/db", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.from = () => chain;
  chain.innerJoin = () => chain;
  chain.where = () => chain;
  chain.limit = async () => rows.value;
  chain.update = () => ({ set: () => ({ where: () => Promise.resolve() }) });
  return { db: chain };
});

import { resolveApiKey, hashApiKey } from "@/lib/auth/api-key";

const base = {
  keyId: "k1", userId: "u1", scopes: ["search"], revokedAt: null, expiresAt: null,
  email: "a@b.c", name: "A", globalRole: "member", capabilities: [],
  suspendedAt: null, emailVerifiedAt: new Date(), mustResetPassword: false,
};

describe("resolveApiKey : rappel de refus", () => {
  const cb = vi.fn();
  beforeEach(() => cb.mockClear());

  it("format invalide", async () => {
    expect(await resolveApiKey("pas-une-cle", cb)).toBeNull();
    expect(cb).toHaveBeenCalledWith("malformed", null);
  });
  it("clé inconnue", async () => {
    rows.value = [];
    expect(await resolveApiKey("lrx_x", cb)).toBeNull();
    expect(cb).toHaveBeenCalledWith("unknown_key", null);
  });
  it("clé révoquée", async () => {
    rows.value = [{ ...base, revokedAt: new Date() }];
    expect(await resolveApiKey("lrx_x", cb)).toBeNull();
    expect(cb).toHaveBeenCalledWith("revoked", "u1");
  });
  it("clé expirée", async () => {
    rows.value = [{ ...base, expiresAt: new Date(Date.now() - 1000) }];
    expect(await resolveApiKey("lrx_x", cb)).toBeNull();
    expect(cb).toHaveBeenCalledWith("expired", "u1");
  });
  it("clé créée avant tokenInvalidatedAt : refusée (item 53)", async () => {
    rows.value = [{ ...base, createdAt: new Date(Date.now() - 60_000), tokenInvalidatedAt: new Date() }];
    expect(await resolveApiKey("lrx_x", cb)).toBeNull();
    expect(cb).toHaveBeenCalledWith("revoked", "u1");
  });
  it("clé créée après tokenInvalidatedAt : acceptée (item 53)", async () => {
    rows.value = [{ ...base, createdAt: new Date(), tokenInvalidatedAt: new Date(Date.now() - 60_000) }];
    expect(await resolveApiKey("lrx_x", cb)).not.toBeNull();
    expect(cb).not.toHaveBeenCalled();
  });
  it("compte suspendu", async () => {
    rows.value = [{ ...base, suspendedAt: new Date() }];
    expect(await resolveApiKey("lrx_x", cb)).toBeNull();
    expect(cb).toHaveBeenCalledWith("account_unusable", "u1");
  });
  it("clé valide : aucun rappel", async () => {
    rows.value = [base];
    expect(await resolveApiKey("lrx_x", cb)).not.toBeNull();
    expect(cb).not.toHaveBeenCalled();
    expect(hashApiKey("lrx_x")).toHaveLength(64);
  });
  it("un rappel qui lève ne fait pas échouer la résolution", async () => {
    rows.value = [];
    expect(await resolveApiKey("lrx_x", () => { throw new Error("boom"); })).toBeNull();
  });
});
