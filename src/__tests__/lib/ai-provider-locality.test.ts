/**
 * Nature local ou cloud d'un fournisseur : attribut explicite de la colonne
 * `ai_providers.locality`, jamais déduit du nom d'hôte (ASVS V14.2.3).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const h = vi.hoisted(() => ({
  requetes: [] as { sql: string; params: unknown[] }[],
}));

vi.mock("@/lib/db", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  const schema = await import("@/lib/db/schema");
  const { executerSql } = await import("./ai-provider-resolver-moteur-sql");
  const db = drizzle(
    async (sql: string, params: unknown[]) => {
      h.requetes.push({ sql, params });
      return { rows: executerSql(sql, params) };
    },
    { schema }
  );
  return { db };
});

import {
  resolveProviderForUsageInOrg,
  resolveEmbeddingProviderInOrg,
  resolveRerankProviderInOrg,
} from "@/lib/ai/provider-resolver";
import {
  assigner,
  donnees,
  reinitialiser,
  FOURNISSEUR_INSTANCE,
  ORG_ACME,
} from "./ai-provider-resolver-moteur-sql";

beforeEach(() => {
  h.requetes.length = 0;
  reinitialiser();
});

function regler(champs: Record<string, unknown>) {
  Object.assign(donnees.ai_providers.find((p) => p.id === FOURNISSEUR_INSTANCE)!, champs);
}

describe("nature du fournisseur : attribut explicite", () => {
  it("hôte privé (nom sans point, IP privée) sans attribut : cloud", async () => {
    for (const url of ["http://litellm:4000/v1", "http://10.0.0.5/v1", "http://localhost:11434/v1"]) {
      regler({ apiBaseUrl: url, locality: "cloud" });
      const r = await resolveProviderForUsageInOrg("chat", null);
      expect(r.locality).toBe("cloud");
    }
  });
  it("hôte public déclaré local : local", async () => {
    regler({ apiBaseUrl: "https://ollama.mondomaine.fr/v1", locality: "local" });
    expect((await resolveProviderForUsageInOrg("chat", null)).locality).toBe("local");
  });
  it("valeur absente ou inconnue : cloud", async () => {
    regler({ locality: undefined });
    expect((await resolveProviderForUsageInOrg("chat", null)).locality).toBe("cloud");
    regler({ locality: "lan" });
    expect((await resolveProviderForUsageInOrg("chat", null)).locality).toBe("cloud");
  });
  it("embeddings et reclassement portent la nature de leur fournisseur", async () => {
    regler({ apiBaseUrl: "https://ollama.mondomaine.fr/v1", locality: "local" });
    assigner({ usageType: "embeddings", providerId: FOURNISSEUR_INSTANCE, model: "e" });
    assigner({ usageType: "rerank", providerId: FOURNISSEUR_INSTANCE, model: "r" });
    expect((await resolveEmbeddingProviderInOrg(ORG_ACME))?.locality).toBe("local");
    expect((await resolveRerankProviderInOrg(ORG_ACME))?.locality).toBe("local");
    regler({ locality: "cloud" });
    expect((await resolveEmbeddingProviderInOrg(ORG_ACME))?.locality).toBe("cloud");
    expect((await resolveRerankProviderInOrg(ORG_ACME))?.locality).toBe("cloud");
  });
});
