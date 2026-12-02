/** Schémas stricts des routes /api/admin/ai/* (ASVS V2.2.1, V15.3.3). */
import "@/lib/db/schema";
import { describe, it, expect, vi } from "vitest";
import { chain, dbMock, req, UID, UID2 } from "./helpers-schema-tranche2";

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "a", globalRole: "super_admin" })),
}));
vi.mock("@/lib/db", async () => {
  const { dbMock } = await import("./helpers-schema-tranche2");
  return { db: dbMock([{ id: "x", key: "k", value: {} }]) };
});
vi.mock("@/app/api/admin/ai/providers/scope", async () => {
  const { NextResponse } = await import("next/server");
  return {
    resolveProviderScope: vi.fn(async () => ({
      ok: false,
      response: NextResponse.json({ error: "nf" }, { status: 404 }),
    })),
  };
});
vi.mock("@/lib/ai/detect-models", () => ({
  detectModels: vi.fn(async () => ({ models: ["m"], details: [] })),
}));
void chain;

const ctx = { params: Promise.resolve({ id: UID }) };

describe("/api/admin/ai/assignments PUT", () => {
  const ok = { usageType: "creation", providerId: UID, model: "m", timeoutSeconds: 30, maxRetries: 1, isEnabled: true };
  it("refuse un champ inconnu", async () => {
    const { PUT } = await import("@/app/api/admin/ai/assignments/route");
    expect((await PUT(req("/x", "PUT", { ...ok, extra: 1 }))).status).toBe(400);
  });
  it("refuse un type faux", async () => {
    const { PUT } = await import("@/app/api/admin/ai/assignments/route");
    expect((await PUT(req("/x", "PUT", { ...ok, timeoutSeconds: "30" }))).status).toBe(400);
  });
  it("accepte le corps du front (champs nuls)", async () => {
    const { PUT } = await import("@/app/api/admin/ai/assignments/route");
    const res = await PUT(req("/x", "PUT", { ...ok, fallbackProviderId: null, fallbackModel: null }));
    expect(res.status).toBe(200);
  });
});

describe("/api/admin/ai/playground POST", () => {
  const ok = { providerId: UID, model: "m", userPrompt: "p", temperature: 0.5, maxTokens: 10, topP: 1 };
  it("refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/admin/ai/playground/route");
    expect((await POST(req("/x", "POST", { ...ok, extra: 1 }))).status).toBe(400);
  });
  it("refuse un type faux", async () => {
    const { POST } = await import("@/app/api/admin/ai/playground/route");
    expect((await POST(req("/x", "POST", { ...ok, temperature: "hot" }))).status).toBe(400);
  });
  it("accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/admin/ai/playground/route");
    expect((await POST(req("/x", "POST", ok))).status).toBe(404);
  });
});

describe("/api/admin/ai/prompts POST", () => {
  const ok = {
    name: "n", slug: "s", usageType: "creation", description: null, systemPrompt: "sp",
    userPromptTemplate: null, variables: [{ name: "a", description: "" }], changeNote: "c",
  };
  it("refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/admin/ai/prompts/route");
    expect((await POST(req("/x", "POST", { ...ok, isActive: false }))).status).toBe(400);
  });
  it("refuse un type faux", async () => {
    const { POST } = await import("@/app/api/admin/ai/prompts/route");
    expect((await POST(req("/x", "POST", { ...ok, variables: "x" }))).status).toBe(400);
  });
  it("accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/admin/ai/prompts/route");
    expect((await POST(req("/x", "POST", ok))).status).not.toBe(400);
  });
});

describe("/api/admin/ai/prompts/[id] PATCH", () => {
  it("refuse un champ inconnu", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/prompts/[id]/route");
    expect((await PATCH(req("/x", "PATCH", { name: "n", slug: "z" }), ctx)).status).toBe(400);
  });
  it("refuse un type faux", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/prompts/[id]/route");
    expect((await PATCH(req("/x", "PATCH", { isActive: "oui" }), ctx)).status).toBe(400);
  });
  it("accepte le corps du front", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/prompts/[id]/route");
    expect((await PATCH(req("/x", "PATCH", { name: "n", description: null }), ctx)).status).toBe(200);
  });
});

describe("/api/admin/ai/prompts/[id]/versions", () => {
  it("POST refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/admin/ai/prompts/[id]/versions/route");
    const body = { systemPrompt: "s", changeNote: "c", promptId: UID2 };
    expect((await POST(req("/x", "POST", body), ctx)).status).toBe(400);
  });
  it("POST refuse un pourcentage hors borne", async () => {
    const { POST } = await import("@/app/api/admin/ai/prompts/[id]/versions/route");
    const body = { systemPrompt: "s", changeNote: "c", trafficPercentage: 500 };
    expect((await POST(req("/x", "POST", body), ctx)).status).toBe(400);
  });
  it("POST accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/admin/ai/prompts/[id]/versions/route");
    const body = {
      systemPrompt: "s", userPromptTemplate: null, variables: [], changeNote: "c",
      isActive: true, trafficPercentage: 100,
    };
    expect((await POST(req("/x", "POST", body), ctx)).status).not.toBe(400);
  });
  it("PATCH refuse un champ inconnu", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/prompts/[id]/versions/route");
    expect((await PATCH(req("/x", "PATCH", { versionId: UID, systemPrompt: "x" }), ctx)).status).toBe(400);
  });
  it("PATCH accepte le corps du front", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/prompts/[id]/versions/route");
    expect((await PATCH(req("/x", "PATCH", { versionId: UID, trafficPercentage: 50 }), ctx)).status).toBe(200);
  });
});

describe("/api/admin/ai/providers/models POST", () => {
  it("refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/admin/ai/providers/models/route");
    const body = { connectorType: "openai_compatible", apiBaseUrl: "http://x", extra: 1 };
    expect((await POST(req("/x", "POST", body))).status).toBe(400);
  });
  it("accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/admin/ai/providers/models/route");
    const body = { connectorType: "openai_compatible", apiBaseUrl: "http://x", apiKey: "k" };
    expect((await POST(req("/x", "POST", body))).status).toBe(200);
  });
});

describe("/api/admin/ai/quotas", () => {
  it("POST refuse un champ inconnu", async () => {
    const { POST } = await import("@/app/api/admin/ai/quotas/route");
    expect((await POST(req("/x", "POST", { scope: "org", extra: 1 }))).status).toBe(400);
  });
  it("POST refuse un type faux", async () => {
    const { POST } = await import("@/app/api/admin/ai/quotas/route");
    expect((await POST(req("/x", "POST", { scope: "org", maxTokens: "beaucoup" }))).status).toBe(400);
  });
  it("POST accepte le corps du front", async () => {
    const { POST } = await import("@/app/api/admin/ai/quotas/route");
    expect((await POST(req("/x", "POST", { scope: "team", scopeId: UID, period: "monthly", maxTokens: null, maxRequests: 5 }))).status).toBe(201);
  });
  it("PATCH refuse un champ inconnu", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/quotas/route");
    expect((await PATCH(req("/x", "PATCH", { id: UID, scope: "user" }))).status).toBe(400);
  });
  it("DELETE refuse un champ inconnu", async () => {
    const { DELETE } = await import("@/app/api/admin/ai/quotas/route");
    expect((await DELETE(req("/x", "DELETE", { id: UID, all: true }))).status).toBe(400);
  });
  it("DELETE accepte le corps du front", async () => {
    const { DELETE } = await import("@/app/api/admin/ai/quotas/route");
    expect((await DELETE(req("/x", "DELETE", { id: UID }))).status).toBe(200);
  });
});

describe("/api/admin/ai/settings PUT", () => {
  it("refuse un corps qui n'est pas un objet", async () => {
    const { PUT } = await import("@/app/api/admin/ai/settings/route");
    expect((await PUT(req("/x", "PUT", [1, 2]))).status).toBe(400);
  });
  it("refuse une valeur de type faux (chaîne au lieu d'objet)", async () => {
    const { PUT } = await import("@/app/api/admin/ai/settings/route");
    expect((await PUT(req("/x", "PUT", { whisper: "x".repeat(10) }))).status).toBe(400);
  });
  it("accepte un objet de réglages", async () => {
    const { PUT } = await import("@/app/api/admin/ai/settings/route");
    expect((await PUT(req("/x", "PUT", { whisper: { enabled: true }, help_assistant_enabled: true }))).status).toBe(200);
  });
});
