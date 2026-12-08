/** Item 18 (V8.2.1, V8.4.1) : filtre de lecture par document (classification + droit document). */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth/check-access", () => ({
  getSpacePermission: vi.fn(),
  getDocumentPermission: vi.fn(),
}));

import { getSpacePermission, getDocumentPermission } from "@/lib/auth/check-access";
import { filterViewableDocuments } from "@/lib/auth/document-visibility";

const spacePerm = vi.mocked(getSpacePermission);
const docPerm = vi.mocked(getDocumentPermission);
const user = { id: "u1", globalRole: "user" } as never;
const row = (id: string, classification: string, createdBy = "autre", spaceId = "s1") => ({
  id, spaceId, classification, createdBy,
});

beforeEach(() => {
  vi.clearAllMocks();
  docPerm.mockResolvedValue(null);
});

describe("filterViewableDocuments", () => {
  it("lecteur d'espace : voit public/internal, pas confidential s'il n'est pas membre, pas secret", async () => {
    spacePerm.mockResolvedValue("viewer");
    const out = await filterViewableDocuments(user, [
      row("a", "public"), row("b", "internal"), row("c", "confidential"), row("d", "secret"),
    ]);
    // "confidential" exige un membre de l'espace : le viewer en est un
    expect(out.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("auteur : voit son document secret", async () => {
    spacePerm.mockResolvedValue("viewer");
    const out = await filterViewableDocuments(user, [row("d", "secret", "u1")]);
    expect(out).toHaveLength(1);
  });

  it("admin d'espace : voit le secret", async () => {
    spacePerm.mockResolvedValue("admin");
    expect(await filterViewableDocuments(user, [row("d", "secret")])).toHaveLength(1);
  });

  it("sans droit sur l'espace (autre organisation incluse) : rien", async () => {
    spacePerm.mockResolvedValue(null);
    expect(await filterViewableDocuments(user, [row("a", "public", "autre", "s-autre-org")])).toEqual([]);
  });

  it("admin global sans droit d'espace : ne passe que par le contrôle de rôle existant", async () => {
    spacePerm.mockResolvedValue(null);
    const admin = { id: "u2", globalRole: "admin" } as never;
    expect(await filterViewableDocuments(admin, [row("a", "secret")])).toHaveLength(1);
  });

  it("calcule la permission d'espace une seule fois par espace", async () => {
    spacePerm.mockResolvedValue("viewer");
    await filterViewableDocuments(user, [row("a", "public"), row("b", "public")]);
    expect(spacePerm).toHaveBeenCalledTimes(1);
  });
});
