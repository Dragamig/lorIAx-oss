// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import { useProposal } from "../use-proposal";

const ID = "11111111-1111-4111-8111-111111111111";
const view = { id: ID, status: "stale" };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  fetchMock = vi.fn(async (url: string) => {
    if (url.includes("/recompute")) return json(422, { code: "plan_failed", error: "Une ou plusieurs lignes n'existent plus." });
    return json(200, { proposals: [view] });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useProposal.recompute en échec", () => {
  it("affiche le message du serveur dans message et en toast, sans changer de proposition", async () => {
    const { result } = renderHook(() => useProposal(ID));
    await waitFor(() => expect(result.current.state).toBe("stale"));
    await act(async () => {
      await result.current.recompute();
    });
    expect(result.current.message).toBe("Une ou plusieurs lignes n'existent plus.");
    expect(toastMock.error).toHaveBeenCalledWith("Une ou plusieurs lignes n'existent plus.");
    expect(result.current.proposal?.id).toBe(ID);
    expect(result.current.busy).toBe(false);
  });
});
