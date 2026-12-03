// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup, fireEvent } from "@testing-library/react"
import { HelpTip } from "./help-tip"

afterEach(cleanup)

describe("HelpTip", () => {
  it("expose un bouton nommé par l'explication", () => {
    render(<HelpTip label="Explication" />)
    expect(screen.getByRole("button", { name: "Explication" })).toBeTruthy()
  })

  it("affiche l'info-bulle au focus clavier", () => {
    render(<HelpTip label="Explication" />)
    fireEvent.focus(screen.getByRole("button", { name: "Explication" }).parentElement as HTMLElement)
    expect(screen.getAllByRole("tooltip").some((el) => !el.hasAttribute("hidden"))).toBe(true)
  })
})
