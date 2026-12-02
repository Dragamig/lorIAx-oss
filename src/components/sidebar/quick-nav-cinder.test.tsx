// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

vi.mock("next-intl", async () => (await import("@/components/media/test-fixtures")).intlMock())
vi.mock("@/i18n/routing", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock("swr", () => ({
  default: (key: string | null) => {
    if (key === "/api/modules/active") return { data: { modules: [] } }
    return { data: { tasks: [] } }
  },
}))

import { QuickNav } from "./quick-nav"

afterEach(cleanup)

describe("QuickNav, Cinder", () => {
  it("le lien /ai affiche Assistant IA avec la tete de chouette et garde data-tour nav-ai", () => {
    render(<QuickNav pathname="/" user={null} />)
    const link = screen.getByRole("link", { name: /Assistant IA/ })
    expect(link.getAttribute("href")).toBe("/ai")
    expect(link.getAttribute("data-tour")).toBe("nav-ai")
    expect(link.querySelector('svg[data-variant="head"]')).not.toBeNull()
    expect(link.getAttribute("aria-current")).toBeNull()
  })

  it("le lien est actif sur /ai", () => {
    render(<QuickNav pathname="/ai" user={null} />)
    const link = screen.getByRole("link", { name: /Assistant IA/ })
    expect(link.className).toContain("bg-sidebar-accent")
    expect(link.className).toContain("font-medium")
  })
})
