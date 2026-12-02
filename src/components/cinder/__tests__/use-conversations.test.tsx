// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

const swr = vi.hoisted(() => ({ keys: [] as Array<string | null>, mutate: vi.fn(), data: undefined as unknown }));
vi.mock("swr", () => ({
  default: (key: string | null) => {
    swr.keys.push(key);
    return { data: swr.data, error: undefined, isLoading: false, mutate: swr.mutate };
  },
}));

import { useConversations } from "../use-conversations";

beforeEach(() => {
  vi.useFakeTimers();
  swr.keys = [];
  swr.mutate.mockClear();
  swr.data = undefined;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useConversations", () => {
  it("liste vide tant que les donnees ne sont pas la", () => {
    const { result } = renderHook(() => useConversations());
    expect(result.current.conversations).toEqual([]);
    expect(swr.keys.at(-1)).toBe("/api/ai/conversations?q=");
  });
  it("la saisie est temporisee de 250 ms avant de changer la cle", () => {
    const { result } = renderHook(() => useConversations());
    act(() => result.current.setQuery("bud get"));
    expect(result.current.query).toBe("bud get");
    expect(swr.keys.at(-1)).toBe("/api/ai/conversations?q=");
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(swr.keys.at(-1)).toBe("/api/ai/conversations?q=");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(swr.keys.at(-1)).toBe("/api/ai/conversations?q=bud%20get");
  });
  it("desactive : cle nulle, rien n'est charge", () => {
    renderHook(() => useConversations(false));
    expect(swr.keys.at(-1)).toBeNull();
  });
  it("reloadConversations est stable entre rendus", () => {
    const { result, rerender } = renderHook(() => useConversations());
    const first = result.current.reloadConversations;
    rerender();
    expect(result.current.reloadConversations).toBe(first);
  });
  it("expose les conversations et reloadConversations declenche mutate", () => {
    swr.data = { conversations: [{ id: "c1", title: "T", lastMessageAt: "2026-11-27T10:00:00.000Z" }] };
    const { result } = renderHook(() => useConversations());
    expect(result.current.conversations).toHaveLength(1);
    result.current.reloadConversations();
    expect(swr.mutate).toHaveBeenCalled();
  });
});
