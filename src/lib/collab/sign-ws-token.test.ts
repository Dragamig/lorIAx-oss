import { beforeEach, describe, expect, it } from "vitest";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { signWsToken } from "./sign-ws-token";
import { decideAuthFailure } from "./auth-failure";
import type { SessionUser } from "@/types";

const user = { id: "u1", email: "a@b.c", name: "A", globalRole: "editor", avatarUrl: null } as unknown as SessionUser;

describe("signWsToken", () => {
  beforeEach(() => {
    process.env.NEXTAUTH_SECRET = "test-secret-test-secret-test-secret";
  });
  it("porte le sid de la session", async () => {
    const t = await signWsToken({ ...user, sid: "s1" } as SessionUser, { orgId: "o1", expiresIn: "1h", audience: "collab" });
    const p = decodeJwt(t!);
    expect(p.sid).toBe("s1");
    expect(p.orgId).toBe("o1");
  });
  it("porte typ et aud", async () => {
    const t = await signWsToken({ ...user, sid: "s1" } as SessionUser, { orgId: "o1", expiresIn: "1h", audience: "chat" });
    expect(decodeJwt(t!).aud).toBe("chat");
    expect(decodeProtectedHeader(t!).typ).toBe("ws+jwt");
  });
  it("renvoie null sans sid", async () => {
    expect(await signWsToken(user, { orgId: "o1", expiresIn: "1h", audience: "collab" })).toBeNull();
  });
});

describe("decideAuthFailure", () => {
  it("renouvelle une seule fois un jeton refusé", () => {
    for (const r of ["permission-denied", "Non autorisé", "Session expirée"]) {
      expect(decideAuthFailure(r, false)).toBe("renew");
      expect(decideAuthFailure(r, true)).not.toBe("renew");
    }
  });
  it("Accès refusé reste distinct et ne renouvelle pas", () => {
    expect(decideAuthFailure("Accès refusé", false)).toBe("access-denied");
  });
});
