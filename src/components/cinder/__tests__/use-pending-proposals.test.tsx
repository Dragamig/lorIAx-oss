// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { usePendingProposals } from "../use-pending-proposals";
import { PROPOSALS_CHANGED_EVENT } from "@/lib/ai/proposals-events";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ proposals: [{ id: "a" }, { id: "b" }] }) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePendingProposals", () => {
  it("une requete au montage, le compteur suit la longueur", async () => {
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    let hook!: ReturnType<typeof renderHook<ReturnType<typeof usePendingProposals>, unknown>>;
    await act(async () => {
      hook = renderHook(() => usePendingProposals(true));
    });
    const { result } = hook;
    expect(result.current.count).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/proposals?status=pending");
    expect(setIntervalSpy).not.toHaveBeenCalled();
  });
  it("refresh : une requete par appel", async () => {
    const { result } = renderHook(() => usePendingProposals(true));
    await waitFor(() => expect(result.current.count).toBe(2));
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ proposals: [] }) });
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.count).toBe(0));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("une requete par evenement cinder:proposals-changed, plus apres demontage", async () => {
    const { result, unmount } = renderHook(() => usePendingProposals(true));
    await waitFor(() => expect(result.current.count).toBe(2));
    act(() => {
      window.dispatchEvent(new Event(PROPOSALS_CHANGED_EVENT));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    unmount();
    window.dispatchEvent(new Event(PROPOSALS_CHANGED_EVENT));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("echec reseau ou HTTP : le compteur garde sa valeur, sans exception", async () => {
    const { result } = renderHook(() => usePendingProposals(true));
    await waitFor(() => expect(result.current.count).toBe(2));
    fetchMock.mockRejectedValueOnce(new Error("net"));
    act(() => result.current.refresh());
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    act(() => result.current.refresh());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(result.current.count).toBe(2);
  });
  it("desactive : aucune requete, aucun ecouteur, compteur a zero", async () => {
    const { result } = renderHook(() => usePendingProposals(false));
    act(() => result.current.refresh());
    window.dispatchEvent(new Event(PROPOSALS_CHANGED_EVENT));
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.count).toBe(0);
  });
  it("active apres coup : lit alors les propositions", async () => {
    const { result, rerender } = renderHook(({ on }) => usePendingProposals(on), { initialProps: { on: false } });
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ on: true });
    await waitFor(() => expect(result.current.count).toBe(2));
  });
  it("reponse perimee ignoree : la derniere requete fait foi", async () => {
    let releaseFirst!: (v: unknown) => void;
    fetchMock.mockReset();
    fetchMock.mockImplementationOnce(() => new Promise((r) => (releaseFirst = r)));
    const { result } = renderHook(() => usePendingProposals(true));
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ proposals: [{ id: "x" }] }) });
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.count).toBe(1));
    await act(async () => {
      releaseFirst({ ok: true, json: async () => ({ proposals: [{ id: "a" }, { id: "b" }, { id: "c" }] }) });
    });
    expect(result.current.count).toBe(1);
  });
});
