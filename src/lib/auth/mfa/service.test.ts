/* eslint-disable @typescript-eslint/no-explicit-any -- doubles de requêtes Drizzle chaînables */
/**
 * V6.3.3 : service MFA (anti-rejeu, codes de secours à usage unique,
 * obligation admin, retrait du dernier facteur).
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { generateSync } from "otplib";

const st = vi.hoisted(() => ({
  rowsFor: (_t: unknown): unknown[] => [],
  updateFor: (_t: unknown, _v: Record<string, unknown>): unknown[] => [],
  inserts: [] as { table: unknown; values: unknown }[],
  deletes: [] as unknown[],
}));

vi.mock("@/lib/db", () => {
  const thenable = (rows: () => unknown[]) => {
    const p: any = {
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(rows()).then(res, rej),
      limit: () => Promise.resolve(rows()),
      returning: () => Promise.resolve(rows()),
      orderBy: () => p,
    };
    return p;
  };
  const db: any = {
    select: vi.fn(() => ({
      from: (t: unknown) => ({ where: () => thenable(() => st.rowsFor(t)) }),
    })),
    insert: vi.fn((t: unknown) => ({
      values: (v: unknown) => {
        st.inserts.push({ table: t, values: v });
        return thenable(() => [{ id: "new-factor" }]);
      },
    })),
    update: vi.fn((t: unknown) => ({
      set: (v: Record<string, unknown>) => ({ where: () => thenable(() => st.updateFor(t, v)) }),
    })),
    delete: vi.fn((t: unknown) => ({
      where: () => {
        st.deletes.push(t);
        return thenable(() => []);
      },
    })),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return { db };
});
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { mfaFactors, mfaBackupCodes } from "@/lib/db/schema";
import { generateTotpSecret, encryptTotpSecret } from "./totp";
import {
  verifySecondFactor,
  generateBackupCodes,
  removeFactor,
  completeTotpEnrollment,
  backupCodeHashes,
} from "./service";
import { mfaEnrollmentRequired } from "./policy";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});

const secret = generateTotpSecret();
const factor = { current: { id: "f1", userId: "u1", type: "totp", secretEncrypted: "", lastUsedStep: null as number | null } };

beforeEach(() => {
  st.inserts = [];
  st.deletes = [];
  factor.current = { id: "f1", userId: "u1", type: "totp", secretEncrypted: encryptTotpSecret(secret, "f1"), lastUsedStep: null };
  st.rowsFor = (t) => (t === mfaFactors ? [factor.current] : []);
  st.updateFor = (t, v) => {
    if (t === mfaFactors && typeof v.lastUsedStep === "number") {
      factor.current.lastUsedStep = v.lastUsedStep;
      return [{ id: "f1" }];
    }
    return [];
  };
});

const now = () => generateSync({ secret });

describe("verifySecondFactor : TOTP", () => {
  it("accepte un code valide", async () => {
    const r = await verifySecondFactor("u1", { totp: now() });
    expect(r).toEqual({ ok: true, method: "totp" });
  });

  it("refuse un code faux", async () => {
    const r = await verifySecondFactor("u1", { totp: "000000" });
    expect(r.ok).toBe(false);
  });

  it("refuse le rejeu du même code", async () => {
    const code = now();
    expect((await verifySecondFactor("u1", { totp: code })).ok).toBe(true);
    const again = await verifySecondFactor("u1", { totp: code });
    expect(again.ok).toBe(false);
  });

  it("refuse le rejeu quand deux requêtes concurrentes passent la lecture", async () => {
    // La mise à jour conditionnelle ne renvoie aucune ligne : l'autre requête a gagné.
    st.updateFor = () => [];
    const r = await verifySecondFactor("u1", { totp: now() });
    expect(r.ok).toBe(false);
  });

  it("refuse tout quand l'utilisateur n'a aucun facteur", async () => {
    st.rowsFor = () => [];
    expect((await verifySecondFactor("u1", { totp: now() })).ok).toBe(false);
  });
});

describe("codes de secours", () => {
  it("génère 10 codes uniques, stockés hachés", async () => {
    const codes = await generateBackupCodes("u1");
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    const ins = st.inserts.find((i) => i.table === mfaBackupCodes);
    const rows = ins!.values as { codeHash: string }[];
    expect(rows).toHaveLength(10);
    for (const r of rows) {
      expect(r.codeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(codes).not.toContain(r.codeHash);
    }
  });

  it("un code de secours ne sert qu'une fois", async () => {
    const [code] = await generateBackupCodes("u1");
    let available = true;
    st.updateFor = (t) => {
      if (t !== mfaBackupCodes) return [];
      if (!available) return [];
      available = false;
      return [{ id: "b1" }];
    };
    expect(await verifySecondFactor("u1", { backupCode: code })).toEqual({ ok: true, method: "backup" });
    expect((await verifySecondFactor("u1", { backupCode: code })).ok).toBe(false);
  });

  it("normalise la saisie (casse, espaces, tiret)", async () => {
    const hashes: unknown[] = [];
    st.updateFor = (t, v) => {
      hashes.push(v);
      return t === mfaBackupCodes ? [{ id: "b1" }] : [];
    };
    expect((await verifySecondFactor("u1", { backupCode: " ABCD EFGH " })).ok).toBe(true);
    expect((await verifySecondFactor("u1", { backupCode: "abcd-efgh" })).ok).toBe(true);
  });

  it("refuse un code de secours vide ou mal formé", async () => {
    expect((await verifySecondFactor("u1", { backupCode: "" })).ok).toBe(false);
    expect((await verifySecondFactor("u1", { backupCode: "x" })).ok).toBe(false);
  });
});

describe("obligation admin et retrait", () => {
  it("exige un facteur pour admin et super_admin seulement", () => {
    expect(mfaEnrollmentRequired("admin", false)).toBe(true);
    expect(mfaEnrollmentRequired("super_admin", false)).toBe(true);
    expect(mfaEnrollmentRequired("admin", true)).toBe(false);
    expect(mfaEnrollmentRequired("member", false)).toBe(false);
    expect(mfaEnrollmentRequired(undefined, false)).toBe(false);
  });

  it("refuse de retirer le dernier facteur d'un admin", async () => {
    st.rowsFor = (t) => (t === mfaFactors ? [{ id: "f1", verifiedAt: new Date() }] : []);
    const r = await removeFactor("u1", "f1", { requireFactor: true });
    expect(r).toEqual({ ok: false, reason: "last_factor" });
    expect(st.deletes).toHaveLength(0);
  });

  it("retire un facteur quand il en reste un autre", async () => {
    st.rowsFor = (t) =>
      t === mfaFactors ? [{ id: "f1", verifiedAt: new Date() }, { id: "f2", verifiedAt: new Date() }] : [];
    const r = await removeFactor("u1", "f1", { requireFactor: true });
    expect(r).toEqual({ ok: true });
    expect(st.deletes).toContain(mfaFactors);
  });

  it("un membre peut retirer son dernier facteur (codes de secours effacés)", async () => {
    st.rowsFor = (t) => (t === mfaFactors ? [{ id: "f1", verifiedAt: new Date() }] : []);
    const r = await removeFactor("u1", "f1", { requireFactor: false });
    expect(r).toEqual({ ok: true });
    expect(st.deletes).toContain(mfaBackupCodes);
  });

  it("facteur inconnu", async () => {
    st.rowsFor = () => [];
    expect(await removeFactor("u1", "zz", { requireFactor: false })).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("enrôlement TOTP", () => {
  it("refuse un code faux et n'active pas le facteur", async () => {
    st.rowsFor = (t) =>
      t === mfaFactors ? [{ id: "f1", userId: "u1", type: "totp", secretEncrypted: encryptTotpSecret(secret, "f1"), verifiedAt: null }] : [];
    const r = await completeTotpEnrollment("u1", "f1", "000000");
    expect(r.ok).toBe(false);
  });

  it("active le facteur et livre 10 codes à la première activation", async () => {
    st.rowsFor = (t) =>
      t === mfaFactors ? [{ id: "f1", userId: "u1", type: "totp", secretEncrypted: encryptTotpSecret(secret, "f1"), verifiedAt: null }] : [];
    st.updateFor = () => [{ id: "f1" }];
    const r = await completeTotpEnrollment("u1", "f1", now());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.backupCodes).toHaveLength(10);
  });
});

describe("I4 : codes de secours et rotation de ENCRYPTION_KEY", () => {
  const OLD = Buffer.alloc(32, 9).toString("base64");
  const NEW = Buffer.alloc(32, 5).toString("base64");

  it("la vérification essaie la clé courante puis les clés précédentes", () => {
    process.env.ENCRYPTION_KEY = OLD;
    const [underOld] = backupCodeHashes("abcdefgh");
    process.env.ENCRYPTION_KEY = NEW;
    process.env.ENCRYPTION_KEYS_PREVIOUS = OLD;
    const hashes = backupCodeHashes("abcdefgh");
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).not.toBe(underOld);
    expect(hashes[1]).toBe(underOld);
    delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    process.env.ENCRYPTION_KEY = OLD;
  });

  it("une clé absente lève une erreur, jamais de clé HMAC vide", async () => {
    const saved = process.env.ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_KEY;
    expect(() => backupCodeHashes("abcdefgh")).toThrow(/ENCRYPTION_KEY/);
    await expect(generateBackupCodes("u1")).rejects.toThrow(/ENCRYPTION_KEY/);
    process.env.ENCRYPTION_KEY = saved;
  });
});
