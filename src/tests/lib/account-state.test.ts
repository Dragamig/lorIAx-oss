/** ASVS V6.3.4 : contrôles d'état de compte uniques, appliqués à toutes les voies. */
import { describe, it, expect } from "vitest";
import {
  checkAccountUsable,
  assertAccountUsable,
  AccountUnusableError,
  type AccountVia,
} from "@/lib/auth/account-state";

const ALL: AccountVia[] = [
  "credentials", "ldap", "session_refresh", "api_key", "caldav_basic", "caldav_bearer", "ws_token",
];
const NON_INTERACTIVE: AccountVia[] = ["api_key", "caldav_basic", "caldav_bearer", "ws_token"];

describe("checkAccountUsable", () => {
  it.each(ALL)("compte sain accepté via %s", (via) => {
    expect(checkAccountUsable({ emailVerifiedAt: new Date(), mustResetPassword: false, suspendedAt: null }, { via })).toBeNull();
  });
  it.each(ALL)("suspendu refusé via %s", (via) => {
    expect(checkAccountUsable({ suspendedAt: new Date() }, { via })).toBe("suspended");
  });
  it.each(ALL)("e-mail non vérifié refusé via %s", (via) => {
    expect(checkAccountUsable({ emailVerifiedAt: null }, { via })).toBe("unverified");
  });
  it.each(NON_INTERACTIVE)("changement forcé refusé via %s", (via) => {
    expect(checkAccountUsable({ mustResetPassword: true }, { via })).toBe("must_reset_password");
  });
  it.each(["credentials", "ldap", "session_refresh"] as AccountVia[])(
    "changement forcé toléré via %s (session limitée)",
    (via) => {
      expect(checkAccountUsable({ mustResetPassword: true }, { via })).toBeNull();
    },
  );
  it("emailVerifiedAt absent (ligne ancienne) compte comme vérifié", () => {
    expect(checkAccountUsable({}, { via: "api_key" })).toBeNull();
  });
  it("assertAccountUsable lève avec la raison", () => {
    expect(() => assertAccountUsable({ suspendedAt: new Date() }, { via: "ws_token" })).toThrow(AccountUnusableError);
  });
});
