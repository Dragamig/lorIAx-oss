/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest"
import { inspectZip } from "@/lib/media/zip-extract/inspect-zip"
import { readZipEntry, ZipLimitError } from "@/lib/media/zip-extract/read-entry"
import { buildZip, toFile } from "@/lib/media/zip-extract/zip-test-utils"
import { FolderCreateError } from "@/lib/media/zip-extract/create-folders"
import { createUploadQueue, type SendFn, type UploadItem } from "./upload-queue"

const target = { spaceId: "s1", folderId: null, tags: [] }
const settle = async (q: ReturnType<typeof createUploadQueue>, pred: (s: UploadItem[]) => boolean) => {
  for (let i = 0; i < 500 && !pred(q.snapshot()); i++) await new Promise((r) => setTimeout(r, 0))
}
const ok = (name: string) => Promise.resolve({ status: 201, body: { id: `id-${name}` } })
const hash = (f: File) => Promise.resolve(`sum-${f.name}`)
const noDups = () => Promise.resolve({})
type Q = ReturnType<typeof createUploadQueue>
const zipPlan = async (files: Record<string, string>, name = "photos.zip") => {
  const f = toFile(await buildZip(files), name)
  const plan = await inspectZip(f)
  if (!plan.ok) throw new Error(plan.reason)
  return { f, plan }
}
const treeOf = (folders: string[][]) => ({
  rootId: "root",
  rootName: "photos",
  byPath: new Map<string, string>([["", "root"], ...folders.map((p, i): [string, string] => [p.join("/"), `d${i}`])]),
})
const createFolders = vi.fn(async (_b: unknown, folders: string[][]) => treeOf(folders))
const parentOf = (q: Q) => q.snapshot().find((i) => i.kind === "zip_group")!
const kidsOf = (q: Q) => q.snapshot().filter((i) => i.groupId)
const groupIdle = (s: UploadItem[]) => {
  const p = s.find((i) => i.kind === "zip_group")
  return !!p && ["done", "error", "cancelled"].includes(p.status)
}
const names = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}.png`, "x"]))
const opts = (send: SendFn, extra = {}) => ({ send, hash, fetchDuplicates: noDups, createFolders, ...extra })

describe("zip : réessai, annulation, mémoire", () => {
  it("réessai après erreur fatale : reprend les index jamais traités", async () => {
    const { f, plan } = await zipPlan(names(4))
    let n = 0
    const readEntry = vi.fn(async (zip: any, entry: any, signal: AbortSignal, budget: any) => {
      if (++n === 2) throw new ZipLimitError("bomb")
      return readZipEntry(zip, entry, signal, budget)
    })
    const sent: string[] = []
    const send: SendFn = (file) => (sent.push(file.name), ok(file.name))
    const q = createUploadQueue(opts(send, { concurrency: 1, readEntry }))
    const id = q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    expect(sent).toEqual(["f0.png"])
    q.retryGroup(id)
    await settle(q, (s) => groupIdle(s) && s.filter((i) => i.groupId && i.status === "done").length === 3)
    expect(sent.sort()).toEqual(["f0.png", "f2.png", "f3.png"])
  })

  it("réessai après quota : les enfants en quota repartent", async () => {
    const { f, plan } = await zipPlan(names(4))
    let n = 0
    const sent: string[] = []
    const send: SendFn = async (file) => {
      sent.push(file.name)
      return ++n === 2 ? { status: 507, body: {} } : ok(file.name)
    }
    const q = createUploadQueue(opts(send, { concurrency: 1 }))
    const id = q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    expect(kidsOf(q).filter((k) => k.error?.kind === "quota")).toHaveLength(3)
    q.retryGroup(id)
    await settle(q, (s) => groupIdle(s) && s.filter((i) => i.groupId && i.status === "done").length === 4)
    expect(kidsOf(q).filter((k) => k.status === "done")).toHaveLength(4)
  })

  it("réessai après échec de dossiers : reprend l'arbre déjà créé", async () => {
    const { f, plan } = await zipPlan({ "a/x.png": "x", "b/y.png": "y" })
    let n = 0
    const calls: any[] = []
    const flaky = vi.fn(async (_b: unknown, folders: string[][], deps: any) => {
      calls.push(deps)
      if (++n === 1) {
        deps.onProgress?.({ rootId: "root", rootName: "photos", byPath: new Map([["", "root"]]) })
        throw new FolderCreateError("network")
      }
      return treeOf(folders)
    })
    const send = vi.fn<SendFn>((file) => ok(file.name))
    const q = createUploadQueue(opts(send, { createFolders: flaky }))
    const id = q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    q.retryGroup(id)
    await settle(q, (s) => groupIdle(s) && s.find((i) => i.kind === "zip_group")!.status === "done")
    expect(calls[1].resume).toMatchObject({ rootId: "root", rootName: "photos" })
    expect(send).toHaveBeenCalledTimes(2)
  })

  it("annulation pendant la lecture : le fichier lu n'est pas mis en file", async () => {
    const { f, plan } = await zipPlan(names(2))
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const readEntry = vi.fn(async (zip: any, entry: any, signal: AbortSignal, budget: any) => {
      await gate
      return readZipEntry(zip, entry, signal, budget)
    })
    const send = vi.fn<SendFn>((file) => ok(file.name))
    const q = createUploadQueue(opts(send, { concurrency: 1, readEntry }))
    const id = q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, () => readEntry.mock.calls.length > 0)
    q.cancelGroup(id)
    release()
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0))
    expect(send).not.toHaveBeenCalled()
    expect(kidsOf(q)).toHaveLength(0)
  })

  it("un seul groupe extrait à la fois", async () => {
    const a = await zipPlan({ "a0.png": "x", "a1.png": "x" }, "a.zip")
    const b = await zipPlan({ "b0.png": "x" }, "b.zip")
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const read: string[] = []
    const readEntry = vi.fn(async (zip: any, entry: any, signal: AbortSignal, budget: any) => {
      read.push(entry.path)
      if (entry.path === "a0.png") await gate
      return readZipEntry(zip, entry, signal, budget)
    })
    const send = vi.fn<SendFn>((file) => ok(file.name))
    const q = createUploadQueue(opts(send, { readEntry }))
    q.addZip(a.f, target, { folderName: "a", plan: a.plan })
    q.addZip(b.f, target, { folderName: "b", plan: b.plan })
    for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0))
    expect(read).toEqual(["a0.png"])
    release()
    await settle(q, (s) => s.filter((i) => i.kind === "zip_group" && i.status === "done").length === 2)
    expect(read.sort()).toEqual(["a0.png", "a1.png", "b0.png"])
  })

  it("message de limite : celle du type de l'entrée fautive (vidéo 200 Mo)", async () => {
    const { f, plan } = await zipPlan({ "clip.mp4": "x" })
    const readEntry = vi.fn(async () => {
      throw new ZipLimitError("bomb")
    })
    const q = createUploadQueue(opts(vi.fn<SendFn>((file) => ok(file.name)), { readEntry }))
    q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    expect(kidsOf(q)[0].error).toMatchObject({ kind: "too_large", limitMb: 200 })
  })
})
