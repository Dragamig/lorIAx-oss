import { describe, expect, it, vi } from "vitest"
import { createUploadQueue, type SendFn, type UploadItem } from "./upload-queue"

const target = { spaceId: "s1", folderId: null, tags: [] }
const file = (name: string) => ({ name, size: 100, type: "image/png" }) as unknown as File
const settle = async (q: ReturnType<typeof createUploadQueue>, pred: (s: UploadItem[]) => boolean) => {
  for (let i = 0; i < 500 && !pred(q.snapshot()); i++) await new Promise((r) => setTimeout(r, 0))
}
const idle = (s: UploadItem[]) => s.every((i) => !["queued", "hashing", "uploading"].includes(i.status))
const hash = (f: File) => Promise.resolve(`sum-${f.name}`)
const noDups = () => Promise.resolve({})

describe("file d'envoi : 429 (relecture thème 1, constat B1)", () => {
  it("réessaie après Retry-After puis réussit", async () => {
    let calls = 0
    const send = vi.fn<SendFn>(() => {
      calls++
      return Promise.resolve(
        calls <= 2
          ? { status: 429, body: {}, retryAfter: 7 }
          : { status: 201, body: { id: "m1" } },
      )
    })
    const sleep = vi.fn(() => Promise.resolve())
    const q = createUploadQueue({ send, hash, fetchDuplicates: noDups, sleep })
    q.add([file("a.png")], target)
    await settle(q, idle)
    expect(q.snapshot()[0].status).toBe("done")
    expect(send).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledWith(7000, expect.anything())
  })

  it("abandonne avec une erreur dédiée après un nombre borné d'essais", async () => {
    const send = vi.fn<SendFn>(() => Promise.resolve({ status: 429, body: {}, retryAfter: 1 }))
    const q = createUploadQueue({ send, hash, fetchDuplicates: noDups, sleep: () => Promise.resolve() })
    q.add([file("a.png")], target)
    await settle(q, idle)
    const item = q.snapshot()[0]
    expect(item.status).toBe("error")
    expect(item.error?.kind).toBe("rate_limited")
    expect(send.mock.calls.length).toBeLessThanOrEqual(6)
    expect(send.mock.calls.length).toBeGreaterThan(1)
  })
})
