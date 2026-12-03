// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../messages/fr.json";

const h = { pathname: "/admin/emails" };

vi.mock("@/i18n/routing", () => ({
  usePathname: () => h.pathname,
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import AdminEmailsLayout from "./layout";

afterEach(cleanup);

const renderLayout = () =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <AdminEmailsLayout>contenu</AdminEmailsLayout>
    </NextIntlClientProvider>,
  );

describe("layout admin courriels", () => {
  it("sous-menu nommé avec trois liens et un seul retour aux modules", () => {
    renderLayout();
    const nav = screen.getByRole("navigation", { name: "Menu de l'administration des courriels" });
    expect(within(nav).getByRole("link", { name: "Configuration" }).getAttribute("href")).toBe("/admin/emails");
    expect(within(nav).getByRole("link", { name: "Courriels types" }).getAttribute("href")).toBe("/admin/emails/templates");
    expect(within(nav).getByRole("link", { name: "Historique" }).getAttribute("href")).toBe("/admin/emails/logs");
    expect(screen.getByRole("heading", { name: "Courriels" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Modules et services/ }).length).toBe(1);
  });

  it("Configuration n'est active que sur la racine, un seul aria-current", () => {
    h.pathname = "/admin/emails/logs";
    renderLayout();
    const nav = screen.getByRole("navigation", { name: "Menu de l'administration des courriels" });
    expect(within(nav).getByRole("link", { name: "Historique" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Configuration" }).getAttribute("aria-current")).toBeNull();
    expect(within(nav).getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page").length).toBe(1);
    h.pathname = "/admin/emails";
  });
});
