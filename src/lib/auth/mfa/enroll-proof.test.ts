/* eslint-disable @typescript-eslint/no-explicit-any -- doubles de requêtes Drizzle chaînables */
/**
 * L2-2 : l'enrôlement du premier facteur exige un code reçu par e-mail,
 * en plus du mot de passe.
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";

const st = vi.hoisted(() => ({
  hasFactor: false,
  challenge: null as null | { id: string; challenge: string; expiresAt: Date },
  sent: [] as { to: string; text?: string }[],
  quotaExceeded: false,
}));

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
      select: vi.fn((cols: Record<string, unknown>) => ({
        from: (t: any) => ({
          where: () =>
            thenable(() => {
              if (t === mfaFactors) return st.hasFactor ? [{ id: "f" }] : [];
              if (t === mfaChallenges) return st.challenge && st.challenge.expiresAt > new Date() ? [st.challenge] : [];
              if ("email" in cols) return [{ email: "a@b.fr", name: "Alice" }];
              return [{ name: "Alice" }];
            }),
        }),
      })),
      insert: vi.fn(() => ({
        values: (v: any) => {
          st.challenge = { id: "c1", challenge: v.challenge, expiresAt: v.expiresAt };
          return thenable(() => []);
        },
      })),
      delete: vi.fn(() => ({
        where: () =>
          thenable(() => {
            const had = !!st.challenge;
            st.challenge = null;
            return had ? [{ id: "c1" }] : [];
          }),
      })),
    },
  };
});
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/rate-limit", () => ({ isQuotaExceeded: vi.fn(async () => st.quotaExceeded) }));
vi.mock("@/lib/email/send", () => ({
  sendEmail: vi.fn(async (p: { to: string; text?: string }) => {
    st.sent.push(p);
    return { success: true };
  }),
}));

import { mfaChallenges, mfaFactors } from "@/lib/db/schema";
import { consumeEnrollmentProof, issueAdminEnrollmentCode, issueEnrollmentProof, notifyFactorAdded } from "./enroll-proof";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});
beforeEach(() => {
  st.hasFactor = false;
  st.challenge = null;
  st.sent = [];
  st.quotaExceeded = false;
});

const mailedCode = () => /: (\d{6})/.exec(st.sent[0].text ?? "")![1];

describe("preuve d'enrôlement par e-mail", () => {
  it("envoie un code à l'adresse du compte au premier facteur", async () => {
    const r = await issueEnrollmentProof("u1", "a@b.fr");
    expect(r).toEqual({ required: true, sent: true });
    expect(st.sent[0].to).toBe("a@b.fr");
    expect(mailedCode()).toMatch(/^\d{6}$/);
    expect(st.challenge!.challenge).not.toContain(mailedCode());
  });

  it("n'exige rien quand le compte a déjà un facteur", async () => {
    st.hasFactor = true;
    expect(await issueEnrollmentProof("u1", "a@b.fr")).toEqual({ required: false, sent: false });
    expect(st.sent).toHaveLength(0);
  });

  it("refuse l'absence de code, un code faux et un code mal formé", async () => {
    await issueEnrollmentProof("u1", "a@b.fr");
    expect(await consumeEnrollmentProof("u1", undefined)).toBe(false);
    expect(await consumeEnrollmentProof("u1", "000000")).toBe(false);
    expect(await consumeEnrollmentProof("u1", "abc")).toBe(false);
  });

  it("accepte le bon code, une seule fois", async () => {
    await issueEnrollmentProof("u1", "a@b.fr");
    const code = mailedCode();
    expect(await consumeEnrollmentProof("u1", ` ${code} `)).toBe(true);
    expect(await consumeEnrollmentProof("u1", code)).toBe(false);
  });

  it("refuse un code expiré", async () => {
    await issueEnrollmentProof("u1", "a@b.fr");
    const code = mailedCode();
    st.challenge!.expiresAt = new Date(Date.now() - 1000);
    expect(await consumeEnrollmentProof("u1", code)).toBe(false);
  });

  it("refuse quand le quota d'essais est épuisé, même avec le bon code", async () => {
    await issueEnrollmentProof("u1", "a@b.fr");
    const code = mailedCode();
    st.quotaExceeded = true;
    expect(await consumeEnrollmentProof("u1", code)).toBe(false);
  });

  it("n'envoie rien quand le quota d'envoi est épuisé", async () => {
    st.quotaExceeded = true;
    expect(await issueEnrollmentProof("u1", "a@b.fr")).toEqual({ required: true, sent: false });
    expect(st.sent).toHaveLength(0);
  });

  it("notifie le titulaire de l'ajout d'un facteur", async () => {
    await notifyFactorAdded("u1", "totp");
    expect(st.sent[0].to).toBe("a@b.fr");
  });
});

describe("code d'enrôlement délivré par un administrateur", () => {
  it("stocke un HMAC valable 24 h, sans envoyer d'e-mail", async () => {
    const { code, expiresAt } = await issueAdminEnrollmentCode("u1");
    expect(code).toMatch(/^\d{6}$/);
    expect(st.challenge!.challenge).not.toContain(code);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(23 * 3600 * 1000);
    expect(st.sent).toHaveLength(0);
  });

  it("est accepté à la place du code e-mail, une seule fois", async () => {
    const { code } = await issueAdminEnrollmentCode("u1");
    expect(await consumeEnrollmentProof("u1", code)).toBe(true);
    expect(await consumeEnrollmentProof("u1", code)).toBe(false);
  });

  it("n'est valable que pour l'utilisateur ciblé", async () => {
    const { code } = await issueAdminEnrollmentCode("u1");
    expect(await consumeEnrollmentProof("u2", code)).toBe(false);
  });

  it("refuse un code expiré ou faux", async () => {
    const { code } = await issueAdminEnrollmentCode("u1");
    expect(await consumeEnrollmentProof("u1", code === "000000" ? "000001" : "000000")).toBe(false);
    st.challenge!.expiresAt = new Date(Date.now() - 1000);
    expect(await consumeEnrollmentProof("u1", code)).toBe(false);
  });

  it("subit le même quota d'essais", async () => {
    const { code } = await issueAdminEnrollmentCode("u1");
    st.quotaExceeded = true;
    expect(await consumeEnrollmentProof("u1", code)).toBe(false);
  });
});

describe("I4 : preuve d'enrôlement et rotation de ENCRYPTION_KEY", () => {
  const OLD = Buffer.alloc(32, 9).toString("base64");
  const NEW = Buffer.alloc(32, 5).toString("base64");

  it("un code émis avant la rotation reste valable via ENCRYPTION_KEYS_PREVIOUS", async () => {
    process.env.ENCRYPTION_KEY = OLD;
    const { code } = await issueAdminEnrollmentCode("u1");
    process.env.ENCRYPTION_KEY = NEW;
    delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    expect(await consumeEnrollmentProof("u1", code)).toBe(false);

    await Promise.resolve();
    process.env.ENCRYPTION_KEY = OLD;
    const again = await issueAdminEnrollmentCode("u1");
    process.env.ENCRYPTION_KEY = NEW;
    process.env.ENCRYPTION_KEYS_PREVIOUS = OLD;
    expect(await consumeEnrollmentProof("u1", again.code)).toBe(true);
    delete process.env.ENCRYPTION_KEYS_PREVIOUS;
    process.env.ENCRYPTION_KEY = OLD;
  });

  it("sans ENCRYPTION_KEY : erreur, jamais de clé HMAC vide", async () => {
    const saved = process.env.ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_KEY;
    await expect(issueAdminEnrollmentCode("u1")).rejects.toThrow(/ENCRYPTION_KEY/);
    process.env.ENCRYPTION_KEY = saved;
  });
});
