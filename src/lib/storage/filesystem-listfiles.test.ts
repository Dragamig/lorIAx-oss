import { describe, expect, it } from "vitest";
import { listFiles } from "./filesystem";

describe("listFiles", () => {
  it("refuse un sous-chemin qui sort de l'espace", async () => {
    await expect(listFiles("space-a", "../")).rejects.toThrow(/interdit/);
    await expect(listFiles("space-a", "../../etc")).rejects.toThrow(/interdit/);
  });

  it("renvoie une liste vide pour un sous-chemin sain mais absent", async () => {
    await expect(listFiles("space-a", "docs")).resolves.toEqual([]);
  });
});
