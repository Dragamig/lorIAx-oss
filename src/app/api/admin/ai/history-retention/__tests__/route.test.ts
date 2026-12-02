import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  user: null as unknown,
  orgId: "org-1" as string | null,
  store: new Map<string, unknown>(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: vi.fn(async () => h.user) }));
vi.mock("@/lib/org/get-request-org", () => ({ getRequestOrgId: vi.fn(async () => h.orgId) }));
const audit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit/log", () => ({ auditLog: audit }));
vi.mock("@/lib/rate-limit", () => ({ getClientIp: () => "203.0.113.7" }));
vi.mock("@/lib/settings/system-settings", () => ({
  getSetting: vi.fn(async (k: string) => h.store.get(k) ?? null),
  setSetting: vi.fn(async (k: string, v: unknown) => {
    h.store.set(k, v);
  }),
}));

import { GET, PUT } from "../route";

const put = (body: unknown) =>
  PUT(new NextRequest("http://localhost/api/admin/ai/history-retention", { method: "PUT", body: JSON.stringify(body) }));

beforeEach(() => {
  h.user = { id: "u1", globalRole: "admin" };
  h.orgId = "org-1";
  h.store.clear();
  audit.mockReset();
});

describe("/api/admin/ai/history-retention", () => {
  it("non connecté, user ou editor : 403, rien d'écrit", async () => {
    for (const u of [null, { id: "u", globalRole: "user" }, { id: "u", globalRole: "editor" }]) {
      h.user = u;
      const g = await GET();
      expect(g.status).toBe(403);
      expect(await g.json()).toEqual({ error: "Non autorisé" });
      expect((await put({ retentionDays: 45 })).status).toBe(403);
    }
    expect(h.store.size).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("organisation non résolue : 404", async () => {
    h.orgId = null;
    const g = await GET();
    expect(g.status).toBe(404);
    expect(await g.json()).toEqual({ error: "Organisation introuvable" });
    expect((await put({ retentionDays: 45 })).status).toBe(404);
    expect(h.store.size).toBe(0);
  });

  it("GET sans réglage rend 30", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ retentionDays: 30 });
  });

  it("GET avec une valeur stockée corrompue rend 30", async () => {
    for (const bad of [{ retentionDays: 0 }, { retentionDays: "30" }, null, {}, 12]) {
      h.store.set("ai_history:org-1", bad);
      expect(await (await GET()).json()).toEqual({ retentionDays: 30 });
    }
  });

  it("PUT écrit sous ai_history:org-1 seulement et journalise", async () => {
    const res = await put({ retentionDays: 45 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, settings: { retentionDays: 45 } });
    expect([...h.store.keys()]).toEqual(["ai_history:org-1"]);
    expect(h.store.get("ai_history:org-1")).toEqual({ retentionDays: 45 });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      "settings.update",
      "u1",
      expect.objectContaining({ keys: ["ai_history"], organizationId: "org-1", settings: { retentionDays: 45 } }),
      "203.0.113.7",
    );
  });

  it("cloisonnement : la valeur de l'organisation 1 n'atteint pas la 2", async () => {
    h.store.set("ai_history:org-2", { retentionDays: 90 });
    await put({ retentionDays: 45 });
    expect(h.store.get("ai_history:org-2")).toEqual({ retentionDays: 90 });
    h.orgId = "org-2";
    expect(await (await GET()).json()).toEqual({ retentionDays: 90 });
    h.store.delete("ai_history:org-2");
    expect(await (await GET()).json()).toEqual({ retentionDays: 30 });
  });

  it("corps invalide : 400, rien d'écrit, aucun journal", async () => {
    const bodies = [
      { retentionDays: 6 },
      { retentionDays: 366 },
      { retentionDays: 30.5 },
      { retentionDays: "30" },
      { retentionDays: null },
      {},
      { retentionDays: 30, orgId: "org-2" },
      { retentionDays: 30, extra: 1 },
    ];
    for (const body of bodies) {
      const res = await put(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Corps invalide" });
    }
    const bad = await PUT(new NextRequest("http://localhost/x", { method: "PUT", body: "{" }));
    expect(bad.status).toBe(400);
    expect(h.store.size).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("bornes 7 et 365 acceptées", async () => {
    expect((await put({ retentionDays: 7 })).status).toBe(200);
    expect((await put({ retentionDays: 365 })).status).toBe(200);
  });
});
