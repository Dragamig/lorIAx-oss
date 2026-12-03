import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  old: null as Record<string, unknown> | null,
  access: vi.fn(),
  allowed: vi.fn(),
  planUpdate: vi.fn(),
  planDelete: vi.fn(),
  planMerge: vi.fn(),
  create: vi.fn(),
  updateSet: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: { update: () => ({ set: (v: unknown) => ({ where: async () => h.updateSet(v) }) }) },
}));
vi.mock("@/lib/ai/chat-actions-settings", () => ({ isProposalTypeAllowed: h.allowed }));
vi.mock("@/lib/ai/chat-tools/context", () => ({
  ToolAccessError: class ToolAccessError extends Error {
    constructor(public readonly code: "not_found" | "forbidden") {
      super("x");
    }
  },
}));
vi.mock("../access", () => ({ assertProposalAccess: h.access }));
vi.mock("../plan-update", () => ({ planUpdateRows: h.planUpdate }));
vi.mock("../plan-delete", () => ({ planDeleteRows: h.planDelete }));
vi.mock("../plan-merge", () => ({ planMergeDuplicates: h.planMerge }));
vi.mock("../store", () => ({ getOwnProposal: async () => h.old, createProposal: h.create }));

import { recomputeProposal } from "../recompute";
import { ToolAccessError } from "@/lib/ai/chat-tools/context";
import { ProposalPlanError } from "../types";

const user = { id: "u1" } as never;
const args = { proposalId: "p1", user, orgId: "o1" };

function proposal(status: string, payload: Record<string, unknown>): Record<string, unknown> {
  return { id: "p1", databaseId: "d1", status, payload };
}
const updatePayload = { type: "update_rows", changes: [{ rowId: "r1", after: { a: 1 } }] };

beforeEach(() => {
  vi.clearAllMocks();
  h.old = proposal("pending", updatePayload);
  h.access.mockResolvedValue(undefined);
  h.allowed.mockResolvedValue(true);
  h.planUpdate.mockResolvedValue({ payload: { type: "update_rows" }, freshness: {} });
  h.create.mockResolvedValue({ id: "p2" });
});

describe("recomputeProposal, rattachement", () => {
  it("la nouvelle proposition reprend conversationId et messageId de l'ancienne", async () => {
    h.old = { ...proposal("pending", updatePayload), conversationId: "c1", messageId: "m1" };
    await recomputeProposal(args);
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "c1", messageId: "m1", replacesId: "p1" }));
  });
});

describe("recomputeProposal, états d'échec", () => {
  it("ligne supprimée : plan_failed", async () => {
    h.planUpdate.mockRejectedValue(new ProposalPlanError("unknown_row", "ligne absente"));
    expect(await recomputeProposal(args)).toEqual({ status: "plan_failed", message: "ligne absente" });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("base supprimée : access_lost not_found", async () => {
    h.access.mockRejectedValue(new ToolAccessError("not_found"));
    expect(await recomputeProposal(args)).toEqual({ status: "access_lost", reason: "not_found" });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("accès retiré : access_lost forbidden", async () => {
    h.access.mockRejectedValue(new ToolAccessError("forbidden"));
    expect(await recomputeProposal(args)).toEqual({ status: "access_lost", reason: "forbidden" });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("actions coupées : refused, planificateur non appelé", async () => {
    h.allowed.mockResolvedValue(false);
    const out = await recomputeProposal(args);
    expect(out).toEqual({ status: "refused", message: "Votre administrateur a désactivé les modifications par Cinder." });
    expect(h.planUpdate).not.toHaveBeenCalled();
  });

  it("création de lignes : not_applicable", async () => {
    h.old = proposal("pending", { type: "create_rows" });
    expect(await recomputeProposal(args)).toEqual({
      status: "not_applicable",
      message: "Une création de lignes n'a rien à recalculer. Demandez à Cinder de la refaire.",
    });
  });

  it("succès : nouvelle proposition, ancienne passée stale", async () => {
    const out = await recomputeProposal(args);
    expect(out).toEqual({ status: "recomputed", proposal: { id: "p2" } });
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ replacesId: "p1", databaseId: "d1" }));
    expect(h.updateSet).toHaveBeenCalledWith({ status: "stale" });
  });

  it("proposition expired : repasse par le planificateur", async () => {
    h.old = proposal("expired", updatePayload);
    const out = await recomputeProposal(args);
    expect(out.status).toBe("recomputed");
    expect(h.planUpdate).toHaveBeenCalledTimes(1);
  });

  it("proposition absente ou d'un autre utilisateur : ToolAccessError not_found", async () => {
    h.old = null;
    await expect(recomputeProposal(args)).rejects.toMatchObject({ code: "not_found" });
  });

  it("revérifie accès et réglage à chaque appel", async () => {
    await recomputeProposal(args);
    await recomputeProposal(args);
    expect(h.access).toHaveBeenCalledTimes(2);
    expect(h.access).toHaveBeenCalledWith(expect.objectContaining({ minPermission: "editor" }));
    expect(h.allowed).toHaveBeenCalledTimes(2);
  });
});
