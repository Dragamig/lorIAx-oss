import { describe, it, expect, vi, beforeEach } from "vitest";

const limitMock = vi.fn();
const whereMock = vi.fn();
const ilikeMock = vi.fn((col: unknown, pattern: string) => ({ pattern }));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (w: unknown) => {
          whereMock(w);
          return { limit: limitMock };
        },
      }),
    }),
  },
}));
vi.mock("@/lib/db/schema", () => ({
  users: { id: "id", name: "name", email: "email", avatarUrl: "avatarUrl" },
}));
vi.mock("drizzle-orm", () => ({
  ilike: (c: unknown, p: string) => ilikeMock(c, p),
  or: (...a: unknown[]) => ({ or: a }),
  and: (...a: unknown[]) => ({ and: a }),
  inArray: () => ({}),
}));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: async () => "o1" }));
vi.mock("@/lib/org/org-members", () => ({ getOrgMemberIds: async () => ["u1", "u2"] }));

import { GET } from "./route";
import { parseSearchLimit } from "@/lib/users/search-limit";

function req(qs: string) {
  const url = new URL(`http://x/api/users/search?${qs}`);
  return { nextUrl: url } as never;
}

describe("users/search", () => {
  beforeEach(() => {
    limitMock.mockReset().mockResolvedValue([]);
    ilikeMock.mockClear();
  });

  it("borne limit entre 1 et 50, défaut 10", () => {
    expect(parseSearchLimit("-5")).toBe(1);
    expect(parseSearchLimit("0")).toBe(1);
    expect(parseSearchLimit("abc")).toBe(10);
    expect(parseSearchLimit(null)).toBe(10);
    expect(parseSearchLimit("100000")).toBe(50);
    expect(parseSearchLimit("20")).toBe(20);
  });

  it("applique la borne à la requête", async () => {
    await GET(req("q=a&limit=100000"));
    expect(limitMock).toHaveBeenCalledWith(50);
  });

  it("échappe les jokers LIKE de q", async () => {
    await GET(req("q=%25"));
    expect(ilikeMock.mock.calls[0][1]).toBe("%\\%%");
    await GET(req("q=a_b"));
    expect(ilikeMock.mock.calls[2][1]).toBe("%a\\_b%");
  });
});
