import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("addLibrary (Excalidraw)", () => {
  it("ne décode pas une seconde fois le paramètre déjà décodé par URLSearchParams", () => {
    const src = readFileSync("src/app/[locale]/(app)/s/[spaceSlug]/[docId]/document-page-client.tsx", "utf8");
    expect(src).not.toMatch(/decodeURIComponent\(\s*addLibraryParam/);
  });
});
