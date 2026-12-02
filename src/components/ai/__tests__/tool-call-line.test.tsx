// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToolCallLine } from "../tool-call-line";

vi.mock("next-intl", () => ({
  useTranslations: (ns?: string) => (key: string) => (ns ? `${ns}.${key}` : key),
}));

afterEach(cleanup);

describe("ToolCallLine", () => {
  it("affiche un nom lisible et l'état en cours", () => {
    render(<ToolCallLine part={{ type: "tool-query_rows", state: "input-available", input: { databaseId: "d1" } }} />);
    const btn = screen.getByRole("button", { name: /cinder\.tools\.query_rows, cinder\.toolStatus\.running\. cinder\.toolShowDetail/ });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/d1/)).toBeNull();
  });

  it("déplie le résultat condensé et expose une info-bulle", () => {
    render(
      <ToolCallLine part={{ type: "tool-find_duplicates", state: "output-available", input: { a: 1 }, output: { groups: 12 } }} />,
    );
    expect(screen.getByText("cinder.toolStatus.done")).toBeTruthy();
    const btn = screen.getByRole("button", { name: /cinder\.tools\.find_duplicates/ });
    expect(screen.getByRole("tooltip", { hidden: true }).textContent).toBe("cinder.toolShowDetail");
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("tooltip", { hidden: true }).textContent).toBe("cinder.toolHideDetail");
    expect(screen.getByText(/"groups": 12/)).toBeTruthy();
  });

  it("affiche le libellé traduit d'un outil connu, aide et signalement compris", () => {
    render(<ToolCallLine part={{ type: "tool-search_help", state: "output-available" }} />);
    expect(screen.getByText("cinder.tools.search_help")).toBeTruthy();
    cleanup();
    render(<ToolCallLine part={{ type: "tool-report_bug", state: "output-available" }} />);
    expect(screen.getByText("cinder.tools.report_bug")).toBeTruthy();
  });

  it("affiche cinder.tools.unknown pour un outil inconnu", () => {
    render(<ToolCallLine part={{ type: "tool-mystere", state: "input-available" }} />);
    expect(screen.getByText("cinder.tools.unknown")).toBeTruthy();
    expect(screen.queryByText(/mystere/)).toBeNull();
  });

  it("tronque un résultat volumineux", () => {
    render(<ToolCallLine part={{ type: "tool-query_rows", state: "output-available", output: "x".repeat(5000) }} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText(/x+…$/).textContent!.length).toBeLessThan(1600);
  });

  it("signale un échec avec son message", () => {
    render(<ToolCallLine part={{ type: "tool-list_databases", state: "output-error", errorText: "Accès refusé" }} />);
    expect(screen.getByText("cinder.toolStatus.failed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("Accès refusé")).toBeTruthy();
  });

  it("traite un nom hérité d'Object comme un outil inconnu", () => {
    render(<ToolCallLine part={{ type: "tool-constructor", state: "input-available" }} />);
    expect(screen.getByText("cinder.tools.unknown")).toBeTruthy();
  });

  it("utilise un message d'échec traduit sans texte d'erreur", () => {
    render(<ToolCallLine part={{ type: "tool-list_databases", state: "output-error" }} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("cinder.toolFailed")).toBeTruthy();
  });
});

describe("couverture des outils du chat", () => {
  it("chaque outil du chat a une icone et un libelle dans les 7 locales", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { KNOWN_TOOL_NAMES } = await import("../tool-call-line");
    const dir = join(process.cwd(), "src/lib/ai/chat-tools");
    const names = new Set<string>(["search_help", "report_bug"]);
    for (const f of ["read-tools.ts", "write-tools.ts", "mail-tools.ts", "create-tools.ts"]) {
      for (const m of readFileSync(join(dir, f), "utf8").matchAll(/const (\w+) = tool\(/g)) names.add(m[1]);
    }
    expect(names.size).toBeGreaterThanOrEqual(13);
    expect([...names].filter((n) => !KNOWN_TOOL_NAMES.includes(n)), "outils sans icone").toEqual([]);
    for (const locale of ["br", "de", "en", "es", "fr", "ja", "zh"]) {
      const tools = JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")).cinder.tools as Record<string, string>;
      expect([...names].filter((n) => !tools[n]), `${locale} : libelles manquants`).toEqual([]);
    }
  });
});
