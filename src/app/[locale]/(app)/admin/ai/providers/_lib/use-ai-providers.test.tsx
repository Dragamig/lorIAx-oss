// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useAiProviders } from "./use-ai-providers";

const provider = { id: "p1", displayName: "Prov", isEnabled: true };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useAiProviders", () => {
  it("lit la liste des fournisseurs", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([provider]))));
    const { result } = renderHook(() => useAiProviders());
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.providers).toHaveLength(1);
  });

  it("lecture en échec (500) : statut error, liste vide, puis reload relit", async () => {
    let ok = false;
    const fetchMock = vi.fn(async () =>
      ok ? new Response(JSON.stringify([provider])) : new Response("{}", { status: 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useAiProviders());
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.providers).toEqual([]);
    ok = true;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.providers).toHaveLength(1);
  });

  it("échec réseau : statut error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("down"))));
    const { result } = renderHook(() => useAiProviders());
    await waitFor(() => expect(result.current.status).toBe("error"));
  });

  it("reload après une lecture réussie ne repasse pas par loading", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([provider]))));
    const { result } = renderHook(() => useAiProviders());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.reload());
    expect(result.current.status).toBe("ready");
  });
});
