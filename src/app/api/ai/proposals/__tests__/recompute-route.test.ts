import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ recompute: vi.fn() }));

vi.mock("@/lib/ai/proposals/recompute", () => ({ recomputeProposal: h.recompute }));
vi.mock("@/lib/ai/chat-tools/context", () => ({
  ToolAccessError: class ToolAccessError extends Error {
    constructor(public readonly code: "not_found" | "forbidden") {
      super("x");
    }
  },
}));
vi.mock("@/lib/auth/require-org-scoped", () => ({
  OrgScopeError: class OrgScopeError extends Error {},
  requireOrgScoped: async () => ({ user: { id: "u1" }, orgId: "o1" }),
}));
vi.mock("@/lib/ai/proposals/apply", () => ({ ApplyBodyError: class ApplyBodyError extends Error {} }));
vi.mock("@/lib/ai/proposals/view", () => ({
  buildProposalViews: async (rows: { id: string }[]) => rows.map((r) => ({ id: r.id })),
}));

import { POST } from "../[id]/recompute/route";
import { ToolAccessError } from "@/lib/ai/chat-tools/context";

const ID = "11111111-1111-4111-8111-111111111111";
async function call(id = ID) {
  const res = await POST(new NextRequest("http://x/api/ai/proposals/x/recompute", { method: "POST" }), {
    params: Promise.resolve({ id }),
  });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => vi.clearAllMocks());

describe("POST /api/ai/proposals/[id]/recompute", () => {
  it("ligne supprimée : 422 plan_failed", async () => {
    h.recompute.mockResolvedValue({ status: "plan_failed", message: "interne" });
    expect(await call()).toEqual({
      status: 422,
      body: { code: "plan_failed", error: "Une ou plusieurs lignes n'existent plus. Demandez à Cinder de refaire la proposition." },
    });
  });

  it("base supprimée : 404 database_gone", async () => {
    h.recompute.mockResolvedValue({ status: "access_lost", reason: "not_found" });
    expect(await call()).toEqual({ status: 404, body: { code: "database_gone", error: "Cette base n'existe plus." } });
  });

  it("accès retiré : 403 access_lost", async () => {
    h.recompute.mockResolvedValue({ status: "access_lost", reason: "forbidden" });
    expect(await call()).toEqual({
      status: 403,
      body: { code: "access_lost", error: "Vous n'avez plus accès en modification à cette base." },
    });
  });

  it("actions coupées : 409 refused", async () => {
    h.recompute.mockResolvedValue({ status: "refused", message: "Votre administrateur a désactivé les modifications par Cinder." });
    expect(await call()).toEqual({
      status: 409,
      body: { code: "refused", error: "Votre administrateur a désactivé les modifications par Cinder." },
    });
  });

  it("création de lignes : 400 not_applicable", async () => {
    h.recompute.mockResolvedValue({
      status: "not_applicable",
      message: "Une création de lignes n'a rien à recalculer. Demandez à Cinder de la refaire.",
    });
    expect(await call()).toEqual({
      status: 400,
      body: { code: "not_applicable", error: "Une création de lignes n'a rien à recalculer. Demandez à Cinder de la refaire." },
    });
  });

  it("succès : { proposal }", async () => {
    h.recompute.mockResolvedValue({ status: "recomputed", proposal: { id: "p2" } });
    expect(await call()).toEqual({ status: 200, body: { proposal: { id: "p2" } } });
  });

  it("proposition d'un autre utilisateur : 404 muet", async () => {
    h.recompute.mockRejectedValue(new ToolAccessError("not_found"));
    expect(await call()).toEqual({ status: 404, body: { error: "Introuvable" } });
  });
});
