// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { Radio } from "lucide-react";
import fr from "../../../messages/fr.json";

const h = { pathname: "/admin/users", slotTabs: [] as unknown[] };

vi.mock("@/i18n/routing", () => ({
  usePathname: () => h.pathname,
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { globalRole: "super_admin" } } }),
}));
vi.mock("@/lib/modules/hooks.client", () => ({ getClientSlots: () => ({ adminTabs: h.slotTabs }) }));

import { AdminShell } from "./admin-shell";
import AdminAILayout from "@/app/[locale]/(app)/admin/ai/layout";

const FIXED_HREFS = [
  "/admin/users",
  "/admin/teams",
  "/admin/templates",
  "/admin/labels",
  "/admin/editor",
  "/admin/modules",
  "/admin/meeting-rooms",
  "/admin/system",
];

let activeModules: string[] = [];

beforeEach(() => {
  h.pathname = "/admin/users";
  h.slotTabs = [];
  activeModules = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({ modules: activeModules }) })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const shell = (role: string, caps: string[] = [], inner: React.ReactNode = "contenu") => (
  <NextIntlClientProvider locale="fr" messages={fr}>
    <AdminShell userRole={role} userCapabilities={caps}>
      {inner}
    </AdminShell>
  </NextIntlClientProvider>
);

const nav = () => screen.getByRole("navigation", { name: "Administration" });
const hrefs = () => within(nav()).getAllByRole("link").map((l) => l.getAttribute("href"));

describe("AdminShell", () => {
  it("super_admin : les sections du noyau dans l'ordre, salles incluses si le module est actif", async () => {
    activeModules = ["meeting-rooms"];
    render(shell("super_admin"));
    await waitFor(() => expect(hrefs()).toContain("/admin/meeting-rooms"));
    expect(hrefs()).toEqual(FIXED_HREFS);
    expect(within(nav()).getByRole("link", { name: "Utilisateurs" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Administration" })).toBeTruthy();
  });

  it("insère un onglet de module à son ancrage", async () => {
    h.slotTabs = [{ href: "/admin/radio", label: "Radio", icon: Radio, access: ["admin"], after: "/admin/teams" }];
    render(shell("admin"));
    await waitFor(() => expect(hrefs()).toContain("/admin/radio"));
    const list = hrefs();
    expect(list.indexOf("/admin/radio")).toBe(list.indexOf("/admin/teams") + 1);
    expect(within(nav()).getByRole("link", { name: "Radio" })).toBeTruthy();
  });

  it("admin sans module salles : pas de Salles", async () => {
    render(shell("admin"));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(hrefs()).not.toContain("/admin/meeting-rooms");
    expect(hrefs()).toContain("/admin/users");
  });

  it("facility_manager ne voit que Salles", async () => {
    activeModules = ["meeting-rooms"];
    render(shell("user", ["facility_manager"]));
    await waitFor(() => expect(hrefs()).toEqual(["/admin/meeting-rooms"]));
  });

  it("éditeur de modèles ne voit que Modèles", async () => {
    render(shell("user", ["template_doc_editor"]));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(hrefs()).toEqual(["/admin/templates"]);
  });

  it("une seule entrée aria-current, avec icône masquée", () => {
    h.pathname = "/admin/teams";
    render(shell("admin"));
    const current = within(nav()).getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page");
    expect(current.map((l) => l.getAttribute("href"))).toEqual(["/admin/teams"]);
    for (const l of within(nav()).getAllByRole("link")) {
      expect(l.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    }
    expect(within(nav()).queryByText("Modules et services", { selector: "a[href='/admin/modules'] + *" })).toBeNull();
  });

  it("une page de configuration de module marque Modules et services", () => {
    h.pathname = "/admin/ai/cinder";
    render(shell("admin"));
    expect(within(nav()).getByRole("link", { name: "Modules et services" }).getAttribute("aria-current")).toBe("page");
  });

  it("pas de lien de retour au niveau 1", () => {
    render(shell("admin"));
    expect(within(nav()).getAllByRole("link").length).toBe(hrefs().length);
    expect(within(nav()).getAllByRole("link").every((l) => FIXED_HREFS.includes(l.getAttribute("href") ?? ""))).toBe(true);
  });
});

describe("deux niveaux : administration et module IA", () => {
  const both = () =>
    render(shell("admin", [], <AdminAILayout>page IA</AdminAILayout>));

  it("deux repères navigation distincts, un aria-current chacun", () => {
    h.pathname = "/admin/ai/cinder";
    both();
    const l1 = screen.getByRole("navigation", { name: "Administration" });
    const l2 = screen.getByRole("navigation", { name: "Menu de l'administration IA" });
    for (const n of [l1, l2]) {
      expect(within(n).getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page").length).toBe(1);
    }
    expect(within(l2).getByRole("link", { name: "Assistant Cinder" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("page IA")).toBeTruthy();
  });

  it("sous md : une seule rangée, deux boutons libellés (section puis module)", () => {
    h.pathname = "/admin/ai/cinder";
    both();
    const b1 = screen.getByRole("button", { name: "Menu de l'administration : Modules et services" });
    const b2 = screen.getByRole("button", { name: /Menu de la section : Intelligence artificielle/ });
    expect(b1.textContent).toBe("Modules et services");
    expect(b2.textContent).toBe("Intelligence artificielle");
    expect(b1.closest("div.flex-nowrap")).toBe(b2.closest("div.flex-nowrap"));
    expect(b1.closest("div.flex-nowrap")).not.toBeNull();
    expect(b1.getAttribute("aria-controls")).not.toBe(b2.getAttribute("aria-controls"));
    expect(b1.getAttribute("aria-expanded")).toBe("false");
  });

  it("niveau 1 seul : un seul bouton", () => {
    h.pathname = "/admin/users";
    render(shell("admin"));
    expect(screen.getAllByRole("button", { name: /^Menu de/ })).toHaveLength(1);
  });

  it("clavier : niveau 1, puis niveau 2, puis contenu ; Entrée sur un lien", async () => {
    h.pathname = "/admin/ai/cinder";
    const user = userEvent.setup();
    render(shell("admin", [], <AdminAILayout><button>action</button></AdminAILayout>));
    const l1 = screen.getByRole("navigation", { name: "Administration" });
    const l2 = screen.getByRole("navigation", { name: "Menu de l'administration IA" });
    const first1 = within(l1).getAllByRole("link")[0];
    first1.focus();
    let guard = 0;
    const seen: string[] = [];
    while (document.activeElement !== screen.getByRole("button", { name: "action" }) && guard++ < 80) {
      await user.tab();
      const el = document.activeElement as HTMLElement;
      seen.push(l1.contains(el) ? "1" : l2.contains(el) ? "2" : el.hasAttribute("aria-expanded") ? "t" : "c");
    }
    const compact = seen.join("").replace(/t/g, "").replace(/(.)\1+/g, "$1");
    expect(compact).toBe("12c");
    const link = within(l2).getAllByRole("link")[1];
    link.focus();
    const click = vi.fn((e: Event) => e.preventDefault());
    link.addEventListener("click", click);
    await user.keyboard("{Enter}");
    expect(click).toHaveBeenCalled();
  });

  it("petit écran : deux boutons repliés par défaut, chacun ouvre sa liste", () => {
    both();
    const b1 = screen.getByRole("button", { name: /^Menu de l'administration/ });
    const b2 = screen.getByRole("button", { name: /^Menu de la section/ });
    expect(b1.getAttribute("aria-expanded")).toBe("false");
    expect(b2.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(b1);
    expect(b1.getAttribute("aria-expanded")).toBe("true");
    expect(b2.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(b2);
    expect(b2.getAttribute("aria-expanded")).toBe("true");
  });
});
