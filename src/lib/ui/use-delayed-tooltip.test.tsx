// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

vi.unmock("@/lib/ui/tooltip-delay")

import { TOOLTIP_DELAY_MS } from "./tooltip-delay"
import { useDelayedTooltip } from "./use-delayed-tooltip"
import { Hint } from "@/components/ui/hint"

function Probe() {
  const { open, handlers } = useDelayedTooltip()
  return (
    <span data-testid="w" {...handlers}>
      {open ? "ouvert" : "ferme"}
    </span>
  )
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("info-bulle différée", () => {
  it("le délai est de 3 secondes", () => {
    expect(TOOLTIP_DELAY_MS).toBe(3000)
  })
  it("s'ouvre après le délai au survol, pas avant", () => {
    render(<Probe />)
    fireEvent.mouseEnter(screen.getByTestId("w"))
    act(() => void vi.advanceTimersByTime(TOOLTIP_DELAY_MS - 1))
    expect(screen.getByTestId("w").textContent).toBe("ferme")
    act(() => void vi.advanceTimersByTime(1))
    expect(screen.getByTestId("w").textContent).toBe("ouvert")
  })
  it("sortie avant le délai : ne s'ouvre jamais ; fermeture immédiate sinon", () => {
    render(<Probe />)
    const w = screen.getByTestId("w")
    fireEvent.mouseEnter(w)
    act(() => void vi.advanceTimersByTime(2000))
    fireEvent.mouseLeave(w)
    act(() => void vi.advanceTimersByTime(5000))
    expect(w.textContent).toBe("ferme")
    fireEvent.focus(w)
    act(() => void vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
    expect(w.textContent).toBe("ouvert")
    fireEvent.keyDown(w, { key: "Escape" })
    expect(w.textContent).toBe("ferme")
  })
  it("Hint : bulle absente à 2 s, présente à 3 s, retirée au blur", () => {
    render(
      <Hint label="Explication">
        <button type="button">Aide</button>
      </Hint>,
    )
    const wrapper = screen.getByRole("button", { name: "Aide" }).parentElement as HTMLElement
    fireEvent.focus(wrapper)
    act(() => void vi.advanceTimersByTime(2000))
    expect(document.body.querySelector("span.fixed")).toBeNull()
    act(() => void vi.advanceTimersByTime(1000))
    expect(document.body.querySelector("span.fixed")).not.toBeNull()
    fireEvent.blur(wrapper)
    expect(document.body.querySelector("span.fixed")).toBeNull()
  })
})
