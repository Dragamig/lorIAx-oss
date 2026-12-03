// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const slots = vi.hoisted(() => ({ helpBugReport: false }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("@/lib/modules/hooks.client", () => ({ getClientSlots: () => slots }));
vi.mock("@/components/ai/proposal-card", () => ({ ProposalCard: ({ proposalId }: { proposalId: string }) => <div data-testid="proposal">{proposalId}</div> }));
vi.mock("@/components/ai/creation-card", () => ({ CreationCard: () => <div /> }));

import { ToolPartView } from "../tool-part-view";

afterEach(() => {
  cleanup();
  slots.helpBugReport = false;
});

describe("ToolPartView lecture seule", () => {
  it("outil inconnu : ligne neutre, aucune alerte", () => {
    render(<ToolPartView part={{ type: "tool-ghost", state: "output-available", output: {} }} />);
    expect(screen.getByText("toolUnavailable")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("report_bug sans emplacement : indisponible ; avec : ligne d'appel", () => {
    render(<ToolPartView part={{ type: "tool-report_bug", state: "output-available", output: { ok: false } }} />);
    expect(screen.getByText("toolUnavailable")).toBeTruthy();
    cleanup();
    slots.helpBugReport = true;
    render(<ToolPartView part={{ type: "tool-report_bug", state: "output-available", output: { ok: false } }} />);
    expect(screen.queryByText("toolUnavailable")).toBeNull();
  });
  it("report_bug brouillon : carte de validation avec Envoyer et Annuler", () => {
    slots.helpBugReport = true;
    render(<ToolPartView part={{ type: "tool-report_bug", state: "output-available", output: { status: "draft", title: "T", description: "D" } }} />);
    expect(screen.getByRole("button", { name: "bug.draft.send" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "bug.draft.cancel" })).toBeTruthy();
  });
  it("not_executed : ligne neutre non destructive, sans texte brut d'erreur", () => {
    const { container } = render(
      <ToolPartView part={{ type: "tool-query_rows", state: "output-error", errorText: "not_executed" }} />,
    );
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain("toolStatus.notExecuted");
    expect(container.innerHTML).not.toContain("text-destructive");
    expect(container.querySelector("[data-state='neutral']")).not.toBeNull();
  });
  it("output-error ordinaire : neutre aussi", () => {
    const { container } = render(<ToolPartView part={{ type: "tool-query_rows", state: "output-error", errorText: "boom" }} />);
    expect(container.innerHTML).not.toContain("text-destructive");
    expect(container.querySelector("[data-state='neutral']")).not.toBeNull();
  });
});
