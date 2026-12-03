/* eslint-disable @typescript-eslint/no-explicit-any -- doubles de requêtes Drizzle chaînables */
/**
 * V6.3.3 : clés d'accès WebAuthn comme second facteur. Défi à usage unique et
 * courte durée, compteur de signature contrôlé. La cryptographie WebAuthn est
 * simulée (`@simplewebauthn/server`), seule la logique de LorIAx est testée.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const st = vi.hoisted(() => ({
  challenges: [] as { userId: string; purpose: string; challenge: string; expiresAt: Date }[],
  factors: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
  updateWins: true,
}));

vi.mock("@/lib/db", () => {
  const thenable = (rows: () => unknown[]) => {
    const p: any = {
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(rows()).then(res, rej),
      limit: () => Promise.resolve(rows()),
      returning: () => Promise.resolve(rows()),
    };
    return p;
  };
  const db: any = {
    select: vi.fn(() => ({
      from: (t: unknown) => ({
        where: () =>
          thenable(() => (t === (globalThis as any).__factorsTable ? st.factors : [])),
      }),
    })),
    insert: vi.fn((t: unknown) => ({
      values: (v: any) => {
        if (t === (globalThis as any).__challengesTable) st.challenges.push(v);
        return thenable(() => []);
      },
    })),
    update: vi.fn(() => ({
      set: (v: Record<string, unknown>) => ({
        where: () =>
          thenable(() => {
            st.updates.push(v);
            return st.updateWins ? [{ id: "f1" }] : [];
          }),
      }),
    })),
    delete: vi.fn((t: unknown) => ({
      where: () =>
        thenable(() => {
          if (t !== (globalThis as any).__challengesTable) return [];
          const taken = st.challenges.splice(0);
          return taken;
        }),
    })),
  };
  return { db };
});
vi.mock("@/lib/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const webauthn = vi.hoisted(() => ({
  generateRegistrationOptions: vi.fn(async () => ({ challenge: "chal-reg", rp: { id: "app.test" } })),
  generateAuthenticationOptions: vi.fn(async () => ({ challenge: "chal-login" })),
  verifyRegistrationResponse: vi.fn(),
  verifyAuthenticationResponse: vi.fn(),
}));
vi.mock("@simplewebauthn/server", () => webauthn);

import { mfaChallenges, mfaFactors } from "@/lib/db/schema";
import {
  beginPasskeyLogin,
  beginPasskeyRegistration,
  verifyPasskeyLogin,
  verifyPasskeyRegistration,
} from "./passkey";
import { verifySecondFactor } from "./service";

(globalThis as any).__factorsTable = mfaFactors;
(globalThis as any).__challengesTable = mfaChallenges;

const storedCred = { id: "cred-1", publicKey: "AQID", counter: 5, transports: ["internal"] };
const assertion = JSON.stringify({ id: "cred-1", rawId: "cred-1", type: "public-key", response: {} });

beforeEach(() => {
  st.challenges = [];
  st.updates = [];
  st.updateWins = true;
  st.factors = [{ id: "f1", userId: "u1", type: "passkey", credential: { ...storedCred }, verifiedAt: new Date() }];
  process.env.NEXTAUTH_URL = "https://app.test";
  webauthn.verifyAuthenticationResponse.mockReset();
  webauthn.verifyRegistrationResponse.mockReset();
  webauthn.verifyAuthenticationResponse.mockResolvedValue({
    verified: true,
    authenticationInfo: { newCounter: 6, credentialID: "cred-1" },
  });
});

describe("défi WebAuthn", () => {
  it("refuse la connexion sans défi émis", async () => {
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(false);
    expect(webauthn.verifyAuthenticationResponse).not.toHaveBeenCalled();
  });

  it("refuse le rejeu d'un défi déjà consommé", async () => {
    await beginPasskeyLogin("u1");
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(true);
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(false);
  });

  it("refuse un défi expiré", async () => {
    await beginPasskeyLogin("u1");
    st.challenges[0].expiresAt = new Date(Date.now() - 1000);
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(false);
    expect(webauthn.verifyAuthenticationResponse).not.toHaveBeenCalled();
  });

  it("consomme le défi même quand la vérification échoue", async () => {
    await beginPasskeyLogin("u1");
    webauthn.verifyAuthenticationResponse.mockRejectedValueOnce(new Error("bad signature"));
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(false);
    expect(st.challenges).toHaveLength(0);
  });

  it("dérive rpID et origine de NEXTAUTH_URL", async () => {
    await beginPasskeyLogin("u1");
    await verifyPasskeyLogin("u1", assertion);
    const arg = webauthn.verifyAuthenticationResponse.mock.calls[0][0] as Record<string, unknown>;
    expect(arg.expectedRPID).toBe("app.test");
    expect(arg.expectedOrigin).toBe("https://app.test");
    expect(arg.expectedChallenge).toBe("chal-login");
  });
});

describe("compteur de signature", () => {
  it("refuse un compteur qui régresse", async () => {
    await beginPasskeyLogin("u1");
    webauthn.verifyAuthenticationResponse.mockResolvedValueOnce({
      verified: true,
      authenticationInfo: { newCounter: 3, credentialID: "cred-1" },
    });
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(false);
    expect(st.updates).toHaveLength(0);
  });

  it("refuse un compteur identique quand il est actif", async () => {
    await beginPasskeyLogin("u1");
    webauthn.verifyAuthenticationResponse.mockResolvedValueOnce({
      verified: true,
      authenticationInfo: { newCounter: 5, credentialID: "cred-1" },
    });
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(false);
  });

  it("accepte un authentificateur qui ne compte pas (0 et 0)", async () => {
    (st.factors[0].credential as { counter: number }).counter = 0;
    await beginPasskeyLogin("u1");
    webauthn.verifyAuthenticationResponse.mockResolvedValueOnce({
      verified: true,
      authenticationInfo: { newCounter: 0, credentialID: "cred-1" },
    });
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(true);
  });

  it("refuse quand la mise à jour conditionnelle est perdue (requête concurrente)", async () => {
    await beginPasskeyLogin("u1");
    st.updateWins = false;
    expect(await verifyPasskeyLogin("u1", assertion)).toBe(false);
  });
});

describe("connexion par clé d'accès", () => {
  it("accepte une assertion valide et met à jour compteur et last_used_at", async () => {
    await beginPasskeyLogin("u1");
    const r = await verifySecondFactor("u1", { passkey: assertion });
    expect(r).toEqual({ ok: true, method: "passkey" });
    const upd = st.updates[0] as { credential: { counter: number }; lastUsedAt: Date };
    expect(upd.credential.counter).toBe(6);
    expect(upd.lastUsedAt).toBeInstanceOf(Date);
  });

  it("refuse une clé inconnue du compte", async () => {
    await beginPasskeyLogin("u1");
    const other = JSON.stringify({ id: "autre", rawId: "autre", type: "public-key", response: {} });
    expect((await verifySecondFactor("u1", { passkey: other })).ok).toBe(false);
  });

  it("refuse une assertion illisible", async () => {
    await beginPasskeyLogin("u1");
    expect((await verifySecondFactor("u1", { passkey: "pas du json" })).ok).toBe(false);
  });

  it("n'émet pas d'options pour un compte sans clé d'accès", async () => {
    st.factors = [];
    expect(await beginPasskeyLogin("u1")).toBeNull();
  });
});

describe("enrôlement", () => {
  it("refuse la vérification sans défi", async () => {
    expect(await verifyPasskeyRegistration("u1", { id: "x" })).toEqual({ ok: false });
  });

  it("refuse un défi rejoué", async () => {
    await beginPasskeyRegistration("u1", "a@b.fr");
    webauthn.verifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: { id: "cred-2", publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ["usb"] },
      },
    });
    expect((await verifyPasskeyRegistration("u1", { id: "cred-2" })).ok).toBe(true);
    expect((await verifyPasskeyRegistration("u1", { id: "cred-2" })).ok).toBe(false);
  });

  it("renvoie l'identifiant, la clé publique en base64url et le compteur", async () => {
    await beginPasskeyRegistration("u1", "a@b.fr");
    webauthn.verifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: { id: "cred-2", publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ["usb"] },
      },
    });
    const r = await verifyPasskeyRegistration("u1", { id: "cred-2" });
    expect(r).toEqual({
      ok: true,
      credential: { id: "cred-2", publicKey: "AQID", counter: 0, transports: ["usb"] },
    });
  });
});
