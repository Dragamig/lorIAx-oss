// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { useProposal } from "../use-proposal";

const ID = "11111111-1111-4111-8111-111111111111";
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/recompute")) return json(200, { proposal: { id: "22222222-2222-4222-8222-222222222222", status: "pending" } });
      if (url.includes("/apply") || url.includes("/dismiss") || url.includes("/undo")) return json(200, {});
      return json(200, { proposals: [{ id: ID, status: "pending" }] });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useProposal : evenement cinder:proposals-changed", () => {
  for (const action of ["apply", "dismiss", "undo", "recompute"] as const) {
    it(`emis apres ${action}`, async () => {
      const listener = vi.fn();
      window.addEventListener("cinder:proposals-changed", listener);
      const { result } = renderHook(() => useProposal(ID));
      await waitFor(() => expect(result.current.state).toBe("pending"));
      expect(listener).not.toHaveBeenCalled();
      await act(async () => {
        await result.current[action]();
      });
      expect(listener).toHaveBeenCalledTimes(1);
      window.removeEventListener("cinder:proposals-changed", listener);
    });
  }
});
