// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const t = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("sonner", () => ({ toast: t }));

import { BugDraftCard } from "../bug-draft-card";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("BugDraftCard", () => {
  it("envoie le brouillon modifie en POST puis fige la carte", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, url: "https://github.com/x/y/issues/9", number: 9 }) });
    render(<BugDraftCard title="T" description="D" />);
    fireEvent.change(screen.getByLabelText("bug.draft.title"), { target: { value: "T2" } });
    fireEvent.click(screen.getByRole("button", { name: "bug.draft.send" }));
    await waitFor(() => expect(t.success).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/help/report-bug");
    expect(JSON.parse(init.body)).toEqual({ title: "T2", description: "D" });
    expect(screen.queryByRole("button", { name: "bug.draft.send" })).toBeNull();
    expect(screen.queryByLabelText("bug.draft.title")).toBeNull();
    expect(screen.getByText("bug.sent")).toBeTruthy();
  });

  it("annuler fige sans appel reseau", () => {
    render(<BugDraftCard title="T" description="D" />);
    fireEvent.click(screen.getByRole("button", { name: "bug.draft.cancel" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "bug.draft.send" })).toBeNull();
  });

  it("echec : toast d'erreur, la carte reste modifiable", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 429, json: async () => ({}) });
    render(<BugDraftCard title="T" description="D" />);
    fireEvent.click(screen.getByRole("button", { name: "bug.draft.send" }));
    await waitFor(() => expect(t.error).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "bug.draft.send" })).toBeTruthy();
  });
});
