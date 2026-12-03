import { describe, it, expect, vi } from "vitest";

const authMock = vi.fn();
vi.mock("@/lib/auth", () => ({ auth: () => authMock() }));

import { getSessionUser } from "@/lib/auth/get-user";

describe("getSessionUser : enrôlement MFA obligatoire", () => {
  it("refuse (null) une session dont l'enrôlement MFA est requis", async () => {
    authMock.mockResolvedValue({ user: { id: "u1", mfaEnrollRequired: true } });
    expect(await getSessionUser()).toBeNull();
  });
  it("rend l'utilisateur sinon", async () => {
    authMock.mockResolvedValue({ user: { id: "u1", mfaEnrollRequired: false } });
    expect(await getSessionUser()).toMatchObject({ id: "u1" });
  });
});
