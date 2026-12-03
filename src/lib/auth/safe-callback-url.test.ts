import { describe, it, expect } from "vitest";
import { safeCallbackUrl } from "./safe-callback-url";

describe("safeCallbackUrl", () => {
  it.each([
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "\\evil.com",
    "https://evil.com",
    "http://evil.com/x",
    "javascript:alert(1)",
    "/%2F%2Fevil.com",
    "/%5Cevil.com",
    "@evil.com",
    "evil.com",
    "/ /evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "",
    null,
    undefined,
  ])("rejette %j", (v) => {
    expect(safeCallbackUrl(v as string | null | undefined)).toBe("/");
  });

  it.each(["/", "/fr/documents?x=1", "/documents/abc#h", "/fr/spaces/a@b"])(
    "accepte %s",
    (v) => {
      expect(safeCallbackUrl(v)).toBe(v);
    },
  );
});
