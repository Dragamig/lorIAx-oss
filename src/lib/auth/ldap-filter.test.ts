import { describe, expect, it } from "vitest";
import { buildLdapFilter, escapeLdapFilter } from "./ldap-filter";

describe("buildLdapFilter (item 52)", () => {
  it("insère l'e-mail échappé", () => {
    expect(buildLdapFilter("(mail={{email}})", "a(b)@x.fr")).toBe("(mail=a\\28b\\29@x.fr)");
  });
  it("ne traite pas $&, $` et $' comme motifs de substitution", () => {
    for (const email of ["a$&b@x.fr", "a$`b@x.fr", "a$'b@x.fr"]) {
      expect(buildLdapFilter("(mail={{email}})", email)).toBe(`(mail=${escapeLdapFilter(email)})`);
    }
  });
  it("rejette un filtre sans {{email}}", () => {
    expect(buildLdapFilter("(objectClass=*)", "a@x.fr")).toBeNull();
  });
});

describe("buildLdapFilter, occurrences multiples", () => {
  it("remplace chaque occurrence de {{email}}", () => {
    expect(buildLdapFilter("(|(mail={{email}})(uid={{email}}))", "a@b.fr")).toBe("(|(mail=a@b.fr)(uid=a@b.fr))");
  });
});
