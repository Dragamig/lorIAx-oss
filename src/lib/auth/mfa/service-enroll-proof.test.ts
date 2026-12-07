/* eslint-disable @typescript-eslint/no-explicit-any -- doubles de requêtes Drizzle chaînables */
/** L2-2 : l'enrôlement forcé du premier facteur est refusé sans la preuve e-mail. */
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { generateSync } from "otplib";

const st = vi.hoisted(() => ({ needsProof: true, proofOk: false, verified: [] as string[] }));

vi.mock("@/lib/db", () => {
  const thenable = (rows: () => unknown[]) => {
    const p: any = {
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(rows()).then(res, rej),
      limit: () => Promise.resolve(rows()),
      returning: () => Promise.resolve(rows()),
    };
    return p;
  };
  return {
    db: {
      select: vi.fn(() => ({
        from: (t: unknown) => ({ where: () => thenable(() => (t === mfaFactors ? [pending] : [])) }),
      })),
      insert: vi.fn(() => ({ values: () => thenable(() => [{ id: "n" }]) })),
      update: vi.fn(() => ({
        set: (v: Record<string, unknown>) => ({
          where: () =>
            thenable(() => {
              if (v.verifiedAt) st.verified.push("f1");
              return [{ id: "f1" }];
            }),
        }),
      })),
      delete: vi.fn(() => ({ where: () => thenable(() => []) })),
    },
  };
});
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("./enroll-proof", () => ({
  needsEnrollmentProof: vi.fn(async () => st.needsProof),
  consumeEnrollmentProof: vi.fn(async () => st.proofOk),
  notifyFactorAdded: vi.fn(async () => undefined),
}));

import { mfaFactors } from "@/lib/db/schema";
import { generateTotpSecret, encryptTotpSecret } from "./totp";
import { completeTotpEnrollment } from "./service";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});
const secret = generateTotpSecret();
const pending = { id: "f1", userId: "u1", type: "totp", secretEncrypted: "", verifiedAt: null };
beforeEach(() => {
  pending.secretEncrypted = encryptTotpSecret(secret, "f1");
  st.needsProof = true;
  st.proofOk = false;
  st.verified = [];
});

describe("enrôlement forcé : preuve e-mail", () => {
  it("refuse le premier facteur sans preuve, même avec le bon code TOTP", async () => {
    const r = await completeTotpEnrollment("u1", "f1", generateSync({ secret }));
    expect(r).toEqual({ ok: false, reason: "email_proof" });
    expect(st.verified).toHaveLength(0);
  });

  it("accepte le premier facteur avec la preuve", async () => {
    st.proofOk = true;
    const r = await completeTotpEnrollment("u1", "f1", generateSync({ secret }), "123456");
    expect(r.ok).toBe(true);
    expect(st.verified).toHaveLength(1);
  });

  it("n'exige pas la preuve pour un facteur supplémentaire", async () => {
    st.needsProof = false;
    const r = await completeTotpEnrollment("u1", "f1", generateSync({ secret }));
    expect(r.ok).toBe(true);
  });
});
