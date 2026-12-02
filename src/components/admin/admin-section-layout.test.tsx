// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Bot } from "lucide-react";
import { NextIntlClientProvider } from "next-intl";
import fr from "../../../messages/fr.json";

vi.mock("@/i18n/routing", () => ({
  usePathname: () => "/admin/ai",
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { AdminSectionLayout } from "./admin-section-layout";

afterEach(cleanup);

const renderLayout = (nested: boolean) =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <main>
        <AdminSectionLayout
          nested={nested}
          title="IA"
          icon={Bot}
          ariaLabel="Menu IA"
          groups={[{ items: [{ id: "a", label: "Alpha", icon: Bot, href: "/admin/ai/a" }] }]}
        >
          contenu
        </AdminSectionLayout>
      </main>
    </NextIntlClientProvider>,
  );

describe("AdminSectionLayout", () => {
  it("en mode nested, aucun <main> imbriqué", () => {
    const { container } = renderLayout(true);
    expect(container.querySelectorAll("main")).toHaveLength(1);
  });

  it("sous md, choisir une entrée referme le panneau", () => {
    renderLayout(true);
    const toggle = screen.getByRole("button", { name: `${fr.admin.subnav.menu} : IA` });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const link = screen.getByRole("link", { name: "Alpha" });
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("le bouton affiche un libellé visible et référence son panneau", () => {
    renderLayout(true);
    const toggle = screen.getByRole("button", { name: `${fr.admin.subnav.menu} : IA` });
    expect(toggle.textContent).toBe("IA");
    const panel = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(panel?.querySelector("nav")).toBeTruthy();
  });
});
