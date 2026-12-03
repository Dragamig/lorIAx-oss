// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"

const inspect = vi.hoisted(() => vi.fn())
vi.mock("@/lib/media/zip-extract/inspect-zip", () => ({ inspectZip: inspect }))

import { useZipChoices } from "./use-zip-choices"

const zip = (name: string) => new File(["x"], name, { type: "application/zip" })

describe("useZipChoices", () => {
  it("n'inspecte qu'un zip à la fois", async () => {
    const resolvers: ((v: unknown) => void)[] = []
    inspect.mockImplementation(() => new Promise((r) => resolvers.push(r)))
    const staged = [zip("a.zip"), zip("b.zip")]
    renderHook(() => useZipChoices(staged))
    await act(async () => {})
    expect(inspect).toHaveBeenCalledTimes(1)
    await act(async () => resolvers[0]({ ok: false, reason: "empty" }))
    await act(async () => {})
    expect(inspect).toHaveBeenCalledTimes(2)
  })
})
