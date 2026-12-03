// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fr from "../../../../../../messages/fr.json";

vi.mock("@/i18n/routing", () => ({
  usePathname: () => "/admin/backups",
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { AdminBackupsTab } from "./backups-tab";

const NAME = "Menu de l'administration des sauvegardes";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      let body: unknown = {};
      if (url.includes("/history")) body = { jobs: [], pagination: { page: 1, total: 7, totalPages: 1 } };
      else if (url.includes("/status")) body = { s3Configured: true, running: [], lastCompleted: {} };
      return { ok: true, json: async () => body };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderTab = () =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <AdminBackupsTab />
    </NextIntlClientProvider>,
  );

describe("sous-menu des sauvegardes", () => {
  it("quatre entrées sans lien, État active, un seul retour aux modules", async () => {
    renderTab();
    const nav = screen.getByRole("navigation", { name: NAME });
    for (const l of ["État", "Destinations", "Planification", "Historique"]) {
      expect(within(nav).getByRole("button", { name: new RegExp(`^${l}`) })).toBeTruthy();
    }
    expect(within(nav).getByRole("button", { name: /^État/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByRole("link", { name: /Modules et services/ }).length).toBe(1);
    await waitFor(() => expect(within(nav).getByRole("button", { name: /^Historique/ }).textContent).toContain("7"));
  });

  it("cliquer une entrée change le panneau et l'entrée active", async () => {
    renderTab();
    const nav = screen.getByRole("navigation", { name: NAME });
    fireEvent.click(within(nav).getByRole("button", { name: /^Planification/ }));
    expect(within(nav).getByRole("button", { name: /^Planification/ }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("button", { name: /^État/ }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("button", { name: /Enregistrer les paramètres/ })).toBeTruthy();
  });

  it("aucun onglet horizontal ne subsiste", () => {
    const src = readFileSync(join(__dirname, "backups-tab.tsx"), "utf8");
    expect(src).not.toContain("border-b-2");
    expect(src).not.toContain("confirm(");
  });
});
