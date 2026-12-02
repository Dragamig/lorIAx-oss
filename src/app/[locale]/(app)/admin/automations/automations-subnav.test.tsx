// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fr from "../../../../../../messages/fr.json";

vi.mock("@/i18n/routing", () => ({
  usePathname: () => "/admin/automations",
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AutomationsAdminClient } from "./automations-admin-client";

const NAME = "Menu de l'administration des automatismes";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({}) })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderClient = () =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <AutomationsAdminClient />
    </NextIntlClientProvider>,
  );

describe("sous-menu des automatismes", () => {
  it("trois entrées, Configuration active, un seul retour aux modules", () => {
    renderClient();
    const nav = screen.getByRole("navigation", { name: NAME });
    expect(within(nav).getAllByRole("button").length).toBe(3);
    expect(within(nav).getByRole("button", { name: "Configuration" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByRole("link", { name: /Modules et services/ }).length).toBe(1);
  });

  it("cliquer Journal change l'entrée active sans navigation", () => {
    renderClient();
    const nav = screen.getByRole("navigation", { name: NAME });
    fireEvent.click(within(nav).getByRole("button", { name: "Journal" }));
    expect(within(nav).getByRole("button", { name: "Journal" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("button", { name: "Configuration" }).getAttribute("aria-current")).toBeNull();
  });

  it("aucun onglet horizontal ne subsiste", () => {
    const src = readFileSync(join(__dirname, "automations-admin-client.tsx"), "utf8");
    expect(src).not.toContain("border-b-2");
  });
});
