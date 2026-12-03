import { describe, it, expect, vi } from "vitest";
import {
  parseLocality,
  providerLocality,
  envProviderLocality,
  maxClassificationForLocality,
  isClassificationAllowed,
  classificationsAbove,
} from "./classification-policy";

describe("nature d'un fournisseur", () => {
  it("parseLocality : seule la valeur local ouvre, le reste est cloud", () => {
    expect(parseLocality("local")).toBe("local");
    for (const v of ["cloud", "", null, undefined, "LOCAL", "lan", 1]) expect(parseLocality(v)).toBe("cloud");
  });
  it("providerLocality : anthropic et mistral toujours cloud, le reste suit l'attribut", () => {
    expect(providerLocality({ connectorType: "anthropic", locality: "local" })).toBe("cloud");
    expect(providerLocality({ connectorType: "mistral", locality: "local" })).toBe("cloud");
    expect(providerLocality({ connectorType: "openai_compatible", locality: "local" })).toBe("local");
    expect(providerLocality({ connectorType: "openai_compatible", locality: "cloud" })).toBe("cloud");
  });
  it("repli ENV : cloud sauf AI_PROVIDER_LOCALITY=local", () => {
    vi.stubEnv("AI_PROVIDER_LOCALITY", "");
    expect(envProviderLocality()).toBe("cloud");
    vi.stubEnv("AI_PROVIDER_LOCALITY", "local");
    expect(envProviderLocality()).toBe("local");
    vi.unstubAllEnvs();
  });
});

describe("plafond de classification", () => {
  it("cloud : jusqu'à interne", () => {
    expect(maxClassificationForLocality("cloud")).toBe("internal");
    expect(isClassificationAllowed("public", "cloud")).toBe(true);
    expect(isClassificationAllowed("internal", "cloud")).toBe(true);
    expect(isClassificationAllowed("confidential", "cloud")).toBe(false);
    expect(isClassificationAllowed("secret", "cloud")).toBe(false);
  });
  it("local : tout", () => {
    expect(maxClassificationForLocality("local")).toBe("secret");
    expect(isClassificationAllowed("secret", "local")).toBe(true);
  });
  it("niveau inconnu : refusé sur cloud", () => {
    expect(isClassificationAllowed("autre", "cloud")).toBe(false);
  });
  it("classificationsAbove liste les niveaux refusés", () => {
    expect(classificationsAbove("cloud")).toEqual(["confidential", "secret"]);
    expect(classificationsAbove("local")).toEqual([]);
  });
});
