// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fr from "../../../../../../messages/fr.json";

const h = { pathname: "/admin/ai/cinder", role: "super_admin" };

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: h.role } } }),
}));

vi.mock("@/i18n/routing", () => ({
  usePathname: () => h.pathname,
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import AdminAILayout from "./layout";

afterEach(() => {
  cleanup();
  h.role = "super_admin";
});

const renderLayout = () =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <AdminAILayout>contenu</AdminAILayout>
    </NextIntlClientProvider>,
  );

const EXPECTED: [string, [string, string][]][] = [
  ["Pilotage", [["Tableau de bord", "/admin/ai"], ["Historique", "/admin/ai/logs"]]],
  [
    "Modèles et services",
    [
      ["Fournisseurs", "/admin/ai/providers"],
      ["Modèles par usage", "/admin/ai/usage"],
      ["Recherche et indexation", "/admin/ai/search"],
      ["Services auto-hébergés", "/admin/ai/self-hosted"],
    ],
  ],
  [
    "Assistants et outils",
    [
      ["Assistant Cinder", "/admin/ai/cinder"],
      ["Prompts", "/admin/ai/prompts"],
      ["Playground", "/admin/ai/playground"],
    ],
  ],
  [
    "Gouvernance",
    [
      ["Accès et permissions", "/admin/ai/access"],
      ["Quotas", "/admin/ai/quotas"],
      ["Alertes et rétention", "/admin/ai/alerts"],
    ],
  ],
];

describe("layout admin IA", () => {
  it("quatre groupes dans l'ordre, douze liens avec leur href", () => {
    renderLayout();
    const nav = screen.getByRole("navigation", { name: "Menu de l'administration IA" });
    const headings = Array.from(nav.querySelectorAll("[data-subnav-group], p, h3")).map((e) => e.textContent);
    let last = -1;
    for (const [group, items] of EXPECTED) {
      const idx = headings.indexOf(group);
      expect(idx, group).toBeGreaterThan(last);
      last = idx;
      for (const [label, href] of items) {
        expect(within(nav).getByRole("link", { name: label }).getAttribute("href"), label).toBe(href);
      }
    }
    expect(within(nav).getAllByRole("link").filter((l) => l.getAttribute("href")?.startsWith("/admin/ai")).length).toBe(12);
    expect(screen.getByRole("heading", { name: "Intelligence artificielle" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Modules et services" }).getAttribute("href")).toBe("/admin/modules");
  });

  it("Assistant Cinder porte aria-current sur /admin/ai/cinder, aucune entrée Réglages", () => {
    renderLayout();
    const nav = screen.getByRole("navigation", { name: "Menu de l'administration IA" });
    expect(within(nav).getByRole("link", { name: "Assistant Cinder" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page").length).toBe(1);
    expect(screen.queryByRole("link", { name: "Réglages" })).toBeNull();
  });

  it("le tableau de bord n'est actif que sur la racine", () => {
    h.pathname = "/admin/ai";
    renderLayout();
    expect(screen.getByRole("link", { name: "Tableau de bord" }).getAttribute("aria-current")).toBe("page");
    h.pathname = "/admin/ai/cinder";
  });

  it("Services auto-hébergés, historique et quotas : visibles au super_admin seulement, neuf autres liens conservés", () => {
    h.role = "admin";
    renderLayout();
    const nav = screen.getByRole("navigation", { name: "Menu de l'administration IA" });
    expect(within(nav).queryByRole("link", { name: "Services auto-hébergés" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Historique" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Quotas" })).toBeNull();
    expect(within(nav).getAllByRole("link").filter((l) => l.getAttribute("href")?.startsWith("/admin/ai")).length).toBe(9);
  });
});
