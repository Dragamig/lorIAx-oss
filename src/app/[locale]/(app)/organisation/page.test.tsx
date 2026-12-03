// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({ slug: null as string | null, leaveProps: [] as Array<{ slug: string }> }));

vi.mock("@/i18n/routing", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/lib/meeting-rooms/feature-flag", () => ({ isMeetingRoomsEnabled: async () => false }));
vi.mock("@/lib/modules/org-context", () => ({ getModuleScopeOrgId: async () => "org-1" }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-org-slug": "faux" }) }));
vi.mock("@/lib/auth/get-user", () => ({ getSessionUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/org/leave-section-slug", () => ({ getLeaveSectionSlug: async () => m.slug }));
vi.mock("@/components/organisation/leave-organization-section", () => ({
  LeaveOrganizationSection: (p: { slug: string }) => {
    m.leaveProps.push(p);
    return <div data-testid="leave">{p.slug}</div>;
  },
}));

import OrganisationPage from "./page";

beforeEach(() => {
  m.leaveProps = [];
});
afterEach(cleanup);

describe("page /organisation", () => {
  it("passe le slug reel de l'organisation, pas l'en-tete ni un repli", async () => {
    m.slug = "acme";
    render(await OrganisationPage());
    expect(screen.getByTestId("leave").textContent).toBe("acme");
  });
  it("section masquee quand aucun slug n'est eligible (organisation par defaut, non membre)", async () => {
    m.slug = null;
    render(await OrganisationPage());
    expect(screen.queryByTestId("leave")).toBeNull();
  });
});
