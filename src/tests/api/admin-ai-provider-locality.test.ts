/**
 * Attribut `locality` d'un fournisseur d'IA : schéma strict, valeur par défaut
 * cloud, journalisation du changement (il ouvre l'accès aux documents
 * confidentiels, ASVS V14.2.3).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  inserted: null as Record<string, unknown> | null,
  updated: null as Record<string, unknown> | null,
  current: "cloud" as string,
  audit: vi.fn(),
  role: "super_admin" as string,
}));

function chain(rows: unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const self: any = {
    then: (r: (v: unknown[]) => void, j?: (e: unknown) => void) => Promise.resolve(rows).then(r, j),
  };
  for (const m of ["from", "where", "orderBy", "limit"]) self[m] = vi.fn(() => self);
  self.returning = vi.fn(() => self);
  self.values = vi.fn((v: Record<string, unknown>) => { h.inserted = v; return self; });
  self.set = vi.fn((v: Record<string, unknown>) => { h.updated = v; return self; });
  return self;
}

vi.mock("@/lib/auth/get-user", () => ({
  getSessionUser: vi.fn(async () => ({ id: "a", globalRole: h.role })),
}));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => "org-a") }));
vi.mock("@/lib/crypto", () => ({ encrypt: (v: string) => `enc:${v}`, decrypt: (v: string) => v }));
vi.mock("@/lib/audit/security-events", () => ({ auditSecurity: h.audit }));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => chain([{ id: "p", organizationId: "org-a", locality: h.current, apiBaseUrl: "http://ollama:11434" }])),
    insert: vi.fn(() => chain([{ id: "n" }])),
    update: vi.fn(() => chain([])),
    delete: vi.fn(() => chain([])),
  },
}));

const ID = "33333333-3333-4333-8333-333333333333";
const req = (method: string, body: unknown) =>
  new NextRequest("http://localhost/api/admin/ai/providers", {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  h.inserted = null;
  h.updated = null;
  h.current = "cloud";
  h.audit.mockReset();
  h.role = "super_admin";
});

describe("fournisseurs IA : locality", () => {
  it("POST sans locality : cloud, aucune journalisation", async () => {
    const { POST } = await import("@/app/api/admin/ai/providers/route");
    const res = await POST(req("POST", { name: "a", displayName: "A" }));
    expect(res.status).toBe(201);
    expect(h.inserted?.locality).toBe("cloud");
    expect(h.audit).not.toHaveBeenCalled();
  });
  it("POST locality local : enregistré et journalisé", async () => {
    const { POST } = await import("@/app/api/admin/ai/providers/route");
    const res = await POST(req("POST", { name: "a", displayName: "A", locality: "local" }));
    expect(res.status).toBe(201);
    expect(h.inserted?.locality).toBe("local");
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit.mock.calls[0][1].details).toMatchObject({ to: "local" });
  });
  it("valeur hors enum refusée en 400", async () => {
    const { POST, PATCH } = await import("@/app/api/admin/ai/providers/route");
    expect((await POST(req("POST", { name: "a", displayName: "A", locality: "lan" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", { id: ID, locality: "lan" }))).status).toBe(400);
  });
  it("PATCH cloud vers local : écrit et journalise l'ancienne et la nouvelle valeur", async () => {
    const { PATCH } = await import("@/app/api/admin/ai/providers/route");
    const res = await PATCH(req("PATCH", { id: ID, locality: "local" }));
    expect(res.status).toBe(200);
    expect(h.updated?.locality).toBe("local");
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit.mock.calls[0][0]).toBe("ai_provider_locality_changed");
    expect(h.audit.mock.calls[0][1].details).toMatchObject({ providerId: ID, from: "cloud", to: "local" });
  });
  it("PATCH sans changement de valeur : pas de journal", async () => {
    h.current = "local";
    const { PATCH } = await import("@/app/api/admin/ai/providers/route");
    await PATCH(req("PATCH", { id: ID, locality: "local" }));
    expect(h.audit).not.toHaveBeenCalled();
  });
  it("admin d'organisation : locality local refusée en 403 (POST et PATCH), cloud accepté", async () => {
    h.role = "admin";
    const { POST, PATCH } = await import("@/app/api/admin/ai/providers/route");
    const post = await POST(
      req("POST", { name: "a", displayName: "A", locality: "local", apiBaseUrl: "http://whisper:8000" }),
    );
    expect(post.status).toBe(403);
    const meta = await POST(
      req("POST", { name: "a", displayName: "A", locality: "local", apiBaseUrl: "http://169.254.169.254" }),
    );
    expect(meta.status).toBe(400);
    expect(h.inserted).toBeNull();
    expect((await PATCH(req("PATCH", { id: ID, locality: "local" }))).status).toBe(403);
    expect(h.updated).toBeNull();
    expect((await POST(req("POST", { name: "a", displayName: "A", locality: "cloud" }))).status).toBe(201);
  });
  it("admin d'organisation : PATCH de apiBaseUrl d'un fournisseur local existant refusé en 403", async () => {
    h.role = "admin";
    h.current = "local";
    const { PATCH } = await import("@/app/api/admin/ai/providers/route");
    expect((await PATCH(req("PATCH", { id: ID, apiBaseUrl: "http://10.0.0.9:8080" }))).status).toBe(403);
    expect((await PATCH(req("PATCH", { id: ID, locality: "cloud" }))).status).toBe(403);
    expect(h.updated).toBeNull();
  });
  it("admin d'organisation : autres champs d'un fournisseur local, ou adresse inchangée, acceptés", async () => {
    h.role = "admin";
    h.current = "local";
    const { PATCH } = await import("@/app/api/admin/ai/providers/route");
    expect((await PATCH(req("PATCH", { id: ID, displayName: "Nouveau" }))).status).toBe(200);
    expect(
      (await PATCH(req("PATCH", { id: ID, locality: "local", apiBaseUrl: "http://ollama:11434" }))).status,
    ).toBe(200);
  });
  it("super_admin : peut modifier l'adresse d'un fournisseur local", async () => {
    h.current = "local";
    const { PATCH } = await import("@/app/api/admin/ai/providers/route");
    expect((await PATCH(req("PATCH", { id: ID, apiBaseUrl: "http://10.0.0.9:8080" }))).status).toBe(200);
  });
});
