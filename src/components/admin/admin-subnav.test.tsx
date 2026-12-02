// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { BarChart3, Bot, ScrollText, Server } from "lucide-react";
import fr from "../../../messages/fr.json";

let mockPath = "/admin/ai/providers";
vi.mock("@/i18n/routing", () => ({
  usePathname: () => mockPath,
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { AdminSubNav, resolveActiveSubNavId, type SubNavGroup, type SubNavItem } from "./admin-subnav";
import { AdminSectionLayout } from "./admin-section-layout";

afterEach(() => {
  cleanup();
  mockPath = "/admin/ai/providers";
});

const items: SubNavItem[] = [
  { id: "dash", label: "Tableau de bord", icon: BarChart3, href: "/admin/ai", exact: true },
  { id: "logs", label: "Historique", icon: ScrollText, href: "/admin/ai/logs" },
  { id: "providers", label: "Fournisseurs", icon: Server, href: "/admin/ai/providers" },
];
const groups: SubNavGroup[] = [
  { label: "Pilotage", items: items.slice(0, 2) },
  { items: items.slice(2) },
];

function wrap(ui: React.ReactElement) {
  return (
    <NextIntlClientProvider locale="fr" messages={fr}>
      {ui}
    </NextIntlClientProvider>
  );
}

describe("resolveActiveSubNavId", () => {
  it("préfixe : un sous-chemin active l'entrée", () => {
    expect(resolveActiveSubNavId("/admin/ai/providers/x", items)).toBe("providers");
  });
  it("exact : la racine ne reste pas active sur une sous-page", () => {
    expect(resolveActiveSubNavId("/admin/ai/logs", items)).toBe("logs");
    expect(resolveActiveSubNavId("/admin/ai", items)).toBe("dash");
  });
  it("la correspondance la plus longue l'emporte", () => {
    const nested: SubNavItem[] = [
      { id: "a", label: "A", icon: Bot, href: "/admin/x" },
      { id: "b", label: "B", icon: Bot, href: "/admin/x/y" },
    ];
    expect(resolveActiveSubNavId("/admin/x/y/z", nested)).toBe("b");
  });
  it("aucune correspondance : null", () => {
    expect(resolveActiveSubNavId("/admin/other", items)).toBeNull();
  });
});

describe("AdminSubNav", () => {
  const base = { title: "Intelligence artificielle", icon: Bot, ariaLabel: "Menu IA", groups };

  it("un seul aria-current, sur l'entrée du chemin", () => {
    render(wrap(<AdminSubNav {...base} backLabel="Modules et services" />));
    const current = document.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain("Fournisseurs");
  });

  it("libellé de groupe seulement si fourni", () => {
    render(wrap(<AdminSubNav {...base} />));
    expect(screen.getByText("Pilotage")).toBeTruthy();
    expect(document.querySelectorAll("[data-subnav-group-label]")).toHaveLength(1);
  });

  it("le lien de retour pointe /admin/modules et disparaît sans backLabel", () => {
    const { unmount } = render(wrap(<AdminSubNav {...base} backLabel="Modules et services" />));
    expect(screen.getByRole("link", { name: /Modules et services/ }).getAttribute("href")).toBe("/admin/modules");
    unmount();
    render(wrap(<AdminSubNav {...base} />));
    expect(screen.queryByRole("link", { name: /Modules et services/ })).toBeNull();
  });

  it("une entrée sans href rend un button et appelle onSelect", () => {
    const onSelect = vi.fn();
    render(
      wrap(
        <AdminSubNav
          {...base}
          groups={[{ items: [{ id: "one", label: "Une", icon: Bot }, { id: "two", label: "Deux", icon: Bot }] }]}
          activeId="two"
          onSelect={onSelect}
        />
      )
    );
    const btn = screen.getByRole("button", { name: "Une" });
    fireEvent.click(btn);
    expect(onSelect).toHaveBeenCalledWith("one");
    expect(screen.getByRole("button", { name: "Deux" }).getAttribute("aria-current")).toBe("page");
  });

  it("chaque entrée a un nom accessible et une icône aria-hidden", () => {
    render(wrap(<AdminSubNav {...base} />));
    for (const label of ["Tableau de bord", "Historique", "Fournisseurs"]) {
      const link = screen.getByRole("link", { name: label });
      expect(link.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    }
  });

  it("le repère de navigation porte le nom donné", () => {
    render(wrap(<AdminSubNav {...base} />));
    expect(screen.getByRole("navigation", { name: "Menu IA" })).toBeTruthy();
  });
});

describe("AdminSectionLayout", () => {
  const props = { title: "Intelligence artificielle", icon: Bot, ariaLabel: "Menu IA", groups };

  it("rend le contenu dans main et un bouton de repli avec aria-expanded", () => {
    render(wrap(<AdminSectionLayout {...props}>contenu</AdminSectionLayout>));
    expect(screen.getByRole("main").textContent).toContain("contenu");
    const toggle = screen.getByRole("button", { name: "Menu de la section : Intelligence artificielle" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("nested : pas de défilement ni de marge propres, barre sticky", () => {
    render(wrap(<AdminSectionLayout {...props} nested>contenu</AdminSectionLayout>));
    expect(screen.queryByRole("main")).toBeNull();
    const main = screen.getByText("contenu");
    expect(main.className).not.toContain("overflow-y-auto");
    expect(main.className).not.toContain("p-6");
    expect(screen.getByRole("navigation", { name: "Menu IA" }).parentElement?.className).toContain("sticky");
  });

  it("non nested : main à défilement propre", () => {
    render(wrap(<AdminSectionLayout {...props}>contenu</AdminSectionLayout>));
    expect(screen.getByRole("main").className).toContain("overflow-y-auto");
  });
});
