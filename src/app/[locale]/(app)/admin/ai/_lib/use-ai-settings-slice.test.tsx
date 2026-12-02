// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const toastApi = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastApi }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: "super_admin" } }, status: "authenticated" }),
}));

import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../../messages/fr.json";
import { useAiSettingsSlice } from "./use-ai-settings-slice";

const wrapper = ({ children }: { children: ReactNode }) => (
  <NextIntlClientProvider locale="fr" messages={fr}>
    {children}
  </NextIntlClientProvider>
);

type Slice = { help: boolean };
const opts = {
  select: (raw: Record<string, unknown>): Slice => ({ help: raw.help_assistant_enabled !== false }),
  toPayload: (v: Slice) => ({ help_assistant_enabled: v.help }),
};

type Call = { method: string; body?: unknown };
let calls: Call[];
let getResponse: () => Response;
let putResponse: () => Response;

beforeEach(() => {
  calls = [];
  getResponse = () => new Response(JSON.stringify({ help_assistant_enabled: true }));
  putResponse = () => new Response(JSON.stringify({ success: true }));
  Object.values(toastApi).forEach((f) => f.mockReset());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return method === "GET" ? getResponse() : putResponse();
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useAiSettingsSlice", () => {
  it("GET 500 : état d'erreur, aucune valeur, aucun PUT", async () => {
    getResponse = () => new Response("{}", { status: 500 });
    const { result } = renderHook(() => useAiSettingsSlice(opts), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.value).toBeNull();
    let ok = true;
    await act(async () => {
      ok = await result.current.save();
    });
    expect(ok).toBe(false);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    expect(toastApi.success).not.toHaveBeenCalled();
  });

  it("modification puis enregistrement : seules les clés de toPayload partent", async () => {
    const { result } = renderHook(() => useAiSettingsSlice(opts), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.isDirty).toBe(false);
    act(() => result.current.setValue({ help: false }));
    expect(result.current.isDirty).toBe(true);
    await act(async () => {
      await result.current.save();
    });
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].body).toEqual({ help_assistant_enabled: false });
    expect(toastApi.success).toHaveBeenCalledTimes(1);
    expect(result.current.isDirty).toBe(false);
  });

  it("ignored non vide : avertissement, pas de succès", async () => {
    putResponse = () => new Response(JSON.stringify({ success: true, ignored: ["ollama"], message: "Écarté" }));
    const { result } = renderHook(() => useAiSettingsSlice(opts), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setValue({ help: false }));
    await act(async () => {
      await result.current.save();
    });
    expect(toastApi.warning).toHaveBeenCalledWith("Écarté");
    expect(toastApi.success).not.toHaveBeenCalled();
  });

  it("discard remet la valeur enregistrée", async () => {
    const { result } = renderHook(() => useAiSettingsSlice(opts), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setValue({ help: false }));
    act(() => result.current.discard());
    expect(result.current.value).toEqual({ help: true });
    expect(result.current.isDirty).toBe(false);
  });

  it("l'Annuler du toast ré-écrit la valeur précédente", async () => {
    const { result } = renderHook(() => useAiSettingsSlice(opts), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setValue({ help: false }));
    await act(async () => {
      await result.current.save();
    });
    const options = toastApi.success.mock.calls[0][1] as { action: { onClick: () => Promise<void> } };
    await act(async () => {
      await options.action.onClick();
    });
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(2);
    expect(puts[1].body).toEqual({ help_assistant_enabled: true });
    expect(result.current.value).toEqual({ help: true });
  });
});
