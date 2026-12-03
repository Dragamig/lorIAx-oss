/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest"
import { inspectZip } from "@/lib/media/zip-extract/inspect-zip"
import { buildZip, toFile } from "@/lib/media/zip-extract/zip-test-utils"
import { FolderCreateError } from "@/lib/media/zip-extract/create-folders"
import { createUploadQueue, type DuplicateInfo, type SendFn, type UploadItem } from "./upload-queue"

const target = { spaceId: "s1", folderId: null, tags: [] }
const file = (name: string, size = 100) => ({ name, size, type: "image/png" }) as unknown as File
const settle = async (q: ReturnType<typeof createUploadQueue>, pred: (s: UploadItem[]) => boolean) => {
  for (let i = 0; i < 500 && !pred(q.snapshot()); i++) await new Promise((r) => setTimeout(r, 0))
}
const idle = (s: UploadItem[]) => s.every((i) => !["queued", "hashing", "uploading"].includes(i.status))
const ok = (name: string): Promise<{ status: number; body: Record<string, unknown> }> =>
  Promise.resolve({ status: 201, body: { id: `id-${name}` } })
const hash = (f: File) => Promise.resolve(`sum-${f.name}`)
const noDups = () => Promise.resolve({})

describe("createUploadQueue", () => {
  it("100 fichiers : trop lourd, refusé 415 et doublon n'arrêtent pas les autres", async () => {
    const files = Array.from({ length: 100 }, (_, i) => file(`f${i}.png`))
    files[10] = file("big.png", 51 * 1024 * 1024)
    files[20] = file("virus.exe")
    const send: SendFn = (f) => (f.name === "virus.exe" ? Promise.resolve({ status: 415, body: {} }) : ok(f.name))
    const fetchDuplicates = vi.fn(async (sums: string[]): Promise<Record<string, DuplicateInfo>> =>
      sums.includes("sum-f30.png")
        ? { "sum-f30.png": { id: "old", filename: "f30.png", spaceName: "Direction", thumbnailUrl: null } }
        : {},
    )
    const q = createUploadQueue({ send, hash, fetchDuplicates })
    q.add(files, target)
    await settle(q, idle)
    const s = q.snapshot()
    expect(s.filter((i) => i.status === "done")).toHaveLength(97)
    const big = s.find((i) => i.name === "big.png")!
    expect(big.error).toEqual({ kind: "too_large", limitMb: 50 })
    const exe = s.find((i) => i.name === "virus.exe")!
    expect(exe.error).toEqual({ kind: "format", ext: ".exe" })
    q.retry(exe.id)
    expect(q.snapshot().find((i) => i.name === "virus.exe")!.status).toBe("error")
    expect(s.find((i) => i.name === "f30.png")!.status).toBe("duplicate")
    expect(Math.max(...fetchDuplicates.mock.calls.map((c) => c[0].length))).toBeLessThanOrEqual(20)
  })

  it("limite par type : 150 Mo de vidéo partent, 201 Mo non, 51 Mo d'image non", async () => {
    const send = vi.fn<SendFn>((f) => ok(f.name))
    const q = createUploadQueue({ send, hash, fetchDuplicates: noDups })
    const mb = 1024 * 1024
    const video = (name: string, size: number) => ({ name, size, type: "video/mp4" }) as unknown as File
    q.add([video("ok.mp4", 150 * mb), video("huge.mp4", 201 * mb), file("big.png", 51 * mb)], target)
    await settle(q, idle)
    const s = q.snapshot()
    expect(s.find((i) => i.name === "ok.mp4")!.status).toBe("done")
    expect(s.find((i) => i.name === "huge.mp4")!.error).toEqual({ kind: "too_large", limitMb: 200 })
    expect(s.find((i) => i.name === "big.png")!.error).toEqual({ kind: "too_large", limitMb: 50 })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("507 au 40e : les non commencés passent en quota, les 39 premiers restent done", async () => {
    let n = 0
    const send: SendFn = async (f) => {
      n++
      return n === 40 ? { status: 507, body: {} } : ok(f.name)
    }
    const q = createUploadQueue({ send, hash, fetchDuplicates: noDups, concurrency: 1 })
    q.add(Array.from({ length: 60 }, (_, i) => file(`f${i}.png`)), target)
    await settle(q, idle)
    const s = q.snapshot()
    expect(s.filter((i) => i.status === "done")).toHaveLength(39)
    const quota = s.filter((i) => i.error?.kind === "quota")
    expect(quota).toHaveLength(21)
    expect(quota[0].error).toEqual({ kind: "quota" })
  })

  it("erreur réseau : retry autorisé puis réussi", async () => {
    let calls = 0
    const send: SendFn = (f) => (++calls === 1 ? Promise.reject(new Error("net")) : ok(f.name))
    const q = createUploadQueue({ send, hash, fetchDuplicates: noDups })
    q.add([file("a.png")], target)
    await settle(q, idle)
    const it = q.snapshot()[0]
    expect(it.error?.kind).toBe("network")
    expect(it.error).toEqual({ kind: "network" })
    q.retry(it.id)
    await settle(q, idle)
    expect(q.snapshot()[0].status).toBe("done")
  })

  it("cancel en cours abandonne la requête sans erreur", async () => {
    let signal: AbortSignal | undefined
    const send: SendFn = (_f, _t, _p, s) => {
      signal = s
      return new Promise((_, reject) => s.addEventListener("abort", () => reject(new DOMException("a", "AbortError"))))
    }
    const q = createUploadQueue({ send, hash, fetchDuplicates: noDups })
    q.add([file("a.png")], target)
    await settle(q, (s) => s[0]?.status === "uploading")
    q.cancel(q.snapshot()[0].id)
    await settle(q, idle)
    expect(signal?.aborted).toBe(true)
    expect(q.snapshot()[0].status).toBe("cancelled")
    expect(q.snapshot()[0].error).toBeUndefined()
  })

  it("concurrence jamais supérieure à 3", async () => {
    let cur = 0
    let max = 0
    const send: SendFn = async (f) => {
      cur++
      max = Math.max(max, cur)
      await new Promise((r) => setTimeout(r, 1))
      cur--
      return ok(f.name)
    }
    const q = createUploadQueue({ send, hash, fetchDuplicates: noDups })
    q.add(Array.from({ length: 12 }, (_, i) => file(`f${i}.png`)), target)
    await settle(q, idle)
    expect(max).toBe(3)
    expect(q.snapshot().every((i) => i.status === "done")).toBe(true)
  })

  it("resolveDuplicate reuse n'envoie rien et expose le mediaId existant", async () => {
    const send = vi.fn<SendFn>((f) => ok(f.name))
    const dup = { id: "old", filename: "a.png", spaceName: "D", thumbnailUrl: null }
    const q = createUploadQueue({ send, hash, fetchDuplicates: async () => ({ "sum-a.png": dup }) })
    q.add([file("a.png")], target)
    await settle(q, (s) => s[0]?.status === "duplicate")
    q.resolveDuplicate(q.snapshot()[0].id, "reuse")
    expect(send).not.toHaveBeenCalled()
    expect(q.snapshot()[0]).toMatchObject({ status: "done", mediaId: "old", reused: true })
  })

  it("resolveDuplicate upload envoie le fichier", async () => {
    const send = vi.fn<SendFn>((f) => ok(f.name))
    const dup = { id: "old", filename: "a.png", spaceName: "D", thumbnailUrl: null }
    const q = createUploadQueue({ send, hash, fetchDuplicates: async () => ({ "sum-a.png": dup }) })
    q.add([file("a.png")], target)
    await settle(q, (s) => s[0]?.status === "duplicate")
    q.resolveDuplicate(q.snapshot()[0].id, "upload")
    await settle(q, idle)
    expect(send).toHaveBeenCalledTimes(1)
    expect(q.snapshot()[0].mediaId).toBe("id-a.png")
  })

  it("au-delà de 50 Mo : pas de hachage ni de test de doublon, envoi direct sans attendre le reste", async () => {
    const mb = 1024 * 1024
    const send = vi.fn<SendFn>((f) => ok(f.name))
    const hashFn = vi.fn((f: File) => (f.name === "slow.png" ? new Promise<string>(() => {}) : Promise.resolve(`sum-${f.name}`)))
    const fetchDuplicates = vi.fn(noDups)
    const q = createUploadQueue({ send, hash: hashFn, fetchDuplicates })
    const video = { name: "big.mp4", size: 150 * mb, type: "video/mp4" } as unknown as File
    q.add([file("slow.png"), video], target)
    await settle(q, (s) => s.find((i) => i.name === "big.mp4")?.status === "done")
    expect(q.snapshot().find((i) => i.name === "big.mp4")!.status).toBe("done")
    expect(hashFn.mock.calls.map((c) => c[0].name)).toEqual(["slow.png"])
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("les fichiers hachés partent par lots de 20 sans attendre la fin du hachage", async () => {
    const send = vi.fn<SendFn>((f) => ok(f.name))
    const hashFn = (f: File) => (f.name === "f21.png" ? new Promise<string>(() => {}) : Promise.resolve(`sum-${f.name}`))
    const q = createUploadQueue({ send, hash: hashFn, fetchDuplicates: noDups })
    q.add(Array.from({ length: 25 }, (_, i) => file(`f${i}.png`)), target)
    await settle(q, (s) => s.filter((i) => i.status === "done").length >= 20)
    expect(q.snapshot().filter((i) => i.status === "done")).toHaveLength(20)
  })
})

describe("envoi par parts dans la file", () => {
  const big = (name = "v.mp4", size = 300 * 1024 * 1024) => ({ name, size, type: "video/mp4", lastModified: 1 }) as unknown as File
  const cfg = { enabled: true, thresholdBytes: 200 * 1024 * 1024, partSize: 16 * 1024 * 1024, maxBytes: 5 * 1024 ** 3 }
  const never = () => Promise.resolve({ status: 500, body: {} })

  it("les tags du dialogue sont transmis à l'envoi par parts", async () => {
    const largeUpload = vi.fn(async (..._a: unknown[]) => ({ ok: true as const, mediaId: "m9" }))
    const q = createUploadQueue({ send: never, largeUpload: largeUpload as never, getConfig: async () => cfg })
    q.add([big()], { ...target, tags: ["pub", "été"] })
    await settle(q, idle)
    expect(largeUpload.mock.calls[0][1]).toMatchObject({ tags: ["pub", "été"] })
  })

  it("route une vidéo au-delà du seuil vers l'envoi par parts", async () => {
    const largeUpload = vi.fn(async () => ({ ok: true as const, mediaId: "m9" }))
    const q = createUploadQueue({ send: never, largeUpload, getConfig: async () => cfg })
    q.add([big()], target)
    await settle(q, idle)
    expect(q.snapshot()[0]).toMatchObject({ status: "done", mediaId: "m9", large: true })
    expect(largeUpload).toHaveBeenCalledTimes(1)
  })

  it("fonction désactivée : trop lourd (200 Mo), aucun envoi", async () => {
    const largeUpload = vi.fn()
    const q = createUploadQueue({ send: never, largeUpload, getConfig: async () => ({ ...cfg, enabled: false }) })
    q.add([big()], target)
    await settle(q, idle)
    expect(q.snapshot()[0].error).toEqual({ kind: "too_large", limitMb: 200 })
    expect(largeUpload).not.toHaveBeenCalled()
  })

  it("pause, reprise, puis annulation d'un envoi en pause supprime côté serveur", async () => {
    let calls = 0
    const largeUpload = vi.fn(
      (_f: File, _t: unknown, h: { signal: AbortSignal }) =>
        new Promise<{ ok: false; reason: "aborted" } | { ok: true; mediaId: string }>((resolve) => {
          calls++
          if (calls === 2) return resolve({ ok: true, mediaId: "m2" })
          h.signal.addEventListener("abort", () => resolve({ ok: false, reason: "aborted" }))
        }),
    )
    const discardLarge = vi.fn(async () => {})
    const q = createUploadQueue({ send: never, largeUpload, getConfig: async () => cfg, discardLarge })
    q.add([big()], target)
    await settle(q, (s) => s[0]?.status === "uploading")
    const id = q.snapshot()[0].id
    q.pause(id)
    await new Promise((r) => setTimeout(r, 5))
    expect(q.snapshot()[0].status).toBe("paused")
    q.resume(id)
    await settle(q, idle)
    expect(q.snapshot()[0].status).toBe("done")

    q.add([big("w.mp4")], target)
    await settle(q, (s) => s[1]?.status === "uploading")
    // calls === 3 : attend l'abandon
    const id2 = q.snapshot()[1].id
    q.pause(id2)
    await new Promise((r) => setTimeout(r, 5))
    q.cancel(id2)
    expect(q.snapshot()[1].status).toBe("cancelled")
    expect(discardLarge).toHaveBeenCalledTimes(1)
  })

  it("coupure réseau : interrompu, puis nouvel essai relance", async () => {
    const largeUpload = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: "network" })
      .mockResolvedValueOnce({ ok: true, mediaId: "m3" })
    const q = createUploadQueue({ send: never, largeUpload, getConfig: async () => cfg })
    q.add([big()], target)
    await settle(q, idle)
    expect(q.snapshot()[0].error?.kind).toBe("interrupted")
    q.retry(q.snapshot()[0].id)
    await settle(q, idle)
    expect(q.snapshot()[0].status).toBe("done")
  })

  it("quota refusé : erreur de quota", async () => {
    const q = createUploadQueue({ send: never, largeUpload: async () => ({ ok: false, reason: "quota" }), getConfig: async () => cfg })
    q.add([big()], target)
    await settle(q, idle)
    expect(q.snapshot()[0].error?.kind).toBe("quota")
  })

  it("remove retire une ligne terminée ou en erreur, jamais un envoi actif", async () => {
    const send: SendFn = (f) => (f.name === "bad.exe" ? Promise.resolve({ status: 415, body: {} }) : ok(f.name))
    const q = createUploadQueue({ send, hash, fetchDuplicates: noDups })
    q.add([file("a.png"), file("bad.exe")], target)
    await settle(q, idle)
    const [a, bad] = q.snapshot()
    expect(a.status).toBe("done")
    expect(bad.status).toBe("error")
    expect(q.remove(a.id)).toBe(true)
    expect(q.remove(bad.id)).toBe(true)
    expect(q.remove("inconnu")).toBe(false)
    expect(q.snapshot()).toHaveLength(0)
    let release: (v: { status: number; body: Record<string, unknown> }) => void = () => {}
    const slow: SendFn = () => new Promise((r) => (release = r))
    const q2 = createUploadQueue({ send: slow, hash, fetchDuplicates: noDups })
    q2.add([file("b.png")], target)
    await settle(q2, (s) => s[0]?.status === "uploading")
    expect(q2.remove(q2.snapshot()[0].id)).toBe(false)
    expect(q2.snapshot()).toHaveLength(1)
    release({ status: 201, body: { id: "x" } })
    await settle(q2, idle)
  })
  it("clearFinished renvoie le nombre de lignes retirées", async () => {
    const q = createUploadQueue({ send: (f) => ok(f.name), hash, fetchDuplicates: noDups })
    q.add([file("a.png"), file("b.png")], target)
    await settle(q, idle)
    expect(q.clearFinished()).toBe(2)
    expect(q.clearFinished()).toBe(0)
  })
})

describe("groupes zip", () => {
  type Q = ReturnType<typeof createUploadQueue>
  const zipPlan = async (files: Record<string, string>) => {
    const f = toFile(await buildZip(files), "photos.zip")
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

  it("addZip crée une ligne parent puis les enfants avec le folderId du dossier créé", async () => {
    const { f, plan } = await zipPlan({ "a.png": "x", "sub/b.png": "x" })
    const send = vi.fn<SendFn>((file) => ok(file.name))
    const q = createUploadQueue(opts(send))
    const id = q.addZip(f, target, { folderName: "photos", plan })
    expect(q.snapshot()[0]).toMatchObject({ id, kind: "zip_group", name: "photos.zip" })
    await settle(q, groupIdle)
    expect(send.mock.calls.map((c) => [c[0].name, c[1].folderId]).sort()).toEqual([
      ["a.png", "root"],
      ["b.png", "d0"],
    ])
    expect(kidsOf(q).every((k) => k.groupId === id)).toBe(true)
    expect(parentOf(q)).toMatchObject({ status: "done", progress: 1, group: { total: 2, done: 2, failed: 0, phase: "done", folderId: "root" } })
  })

  it("pas d'envoi enfant avant la création du dossier", async () => {
    const { f, plan } = await zipPlan(names(2))
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slow = vi.fn(async (_b: unknown, folders: string[][]) => {
      await gate
      return treeOf(folders)
    })
    const send = vi.fn<SendFn>((file) => ok(file.name))
    const q = createUploadQueue(opts(send, { createFolders: slow }))
    q.addZip(f, target, { folderName: "photos", plan })
    await new Promise((r) => setTimeout(r, 20))
    expect(send).not.toHaveBeenCalled()
    expect(parentOf(q).group?.phase).toBe("folders")
    expect(kidsOf(q)).toHaveLength(0)
    release()
    await settle(q, groupIdle)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it("415 serveur sur un enfant : enfant en erreur format, parent partiel", async () => {
    const { f, plan } = await zipPlan(names(3))
    const send: SendFn = (file) => (file.name === "f1.png" ? Promise.resolve({ status: 415, body: {} }) : ok(file.name))
    const q = createUploadQueue(opts(send))
    q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    expect(kidsOf(q).find((k) => k.name === "f1.png")!.error).toEqual({ kind: "format", ext: ".png" })
    expect(parentOf(q)).toMatchObject({ status: "error", group: { phase: "partial", done: 2, failed: 1, total: 3 } })
  })

  it("l'agrégat done/total/progress suit les enfants", async () => {
    const { f, plan } = await zipPlan(names(2))
    const gates: Array<() => void> = []
    const send: SendFn = (file) => new Promise((r) => gates.push(() => r({ status: 201, body: { id: file.name } })))
    const q = createUploadQueue(opts(send, { concurrency: 1 }))
    q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, () => gates.length === 1)
    expect(parentOf(q).group).toMatchObject({ done: 0, total: 2 })
    gates[0]()
    await settle(q, () => gates.length === 2)
    expect(parentOf(q)).toMatchObject({ status: "uploading", progress: 0.5, group: { done: 1, total: 2 } })
    gates[1]()
    await settle(q, groupIdle)
    expect(parentOf(q).progress).toBe(1)
  })

  it("échec de création de dossier : parent en erreur, aucun enfant, retryGroup relance", async () => {
    const { f, plan } = await zipPlan(names(2))
    let n = 0
    const flaky = vi.fn(async (_b: unknown, folders: string[][]) => {
      if (++n === 1) throw new FolderCreateError("network")
      return treeOf(folders)
    })
    const send = vi.fn<SendFn>((file) => ok(file.name))
    const q = createUploadQueue(opts(send, { createFolders: flaky }))
    const id = q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    expect(parentOf(q)).toMatchObject({ status: "error", error: { kind: "network" }, group: { phase: "error" } })
    expect(kidsOf(q)).toHaveLength(0)
    expect(send).not.toHaveBeenCalled()
    q.retryGroup(id)
    await settle(q, (s) => groupIdle(s) && s.find((i) => i.kind === "zip_group")!.status === "done")
    expect(send).toHaveBeenCalledTimes(2)
    expect(parentOf(q).status).toBe("done")
  })

  it("507 sur un enfant : les restants passent en quota, parent partiel avec message quota", async () => {
    const { f, plan } = await zipPlan(names(6))
    let n = 0
    const send: SendFn = async (file) => (++n === 2 ? { status: 507, body: {} } : ok(file.name))
    const q = createUploadQueue(opts(send, { concurrency: 1 }))
    q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    const kids = kidsOf(q)
    expect(kids).toHaveLength(6)
    expect(kids.filter((k) => k.status === "done")).toHaveLength(1)
    expect(kids.filter((k) => k.error?.kind === "quota")).toHaveLength(5)
    expect(parentOf(q)).toMatchObject({ status: "error", error: { kind: "quota" }, group: { phase: "partial", done: 1, failed: 5 } })
  })

  it("cancelGroup annule les enfants en cours et en attente, garde les terminés, n'extrait plus rien", async () => {
    const { f, plan } = await zipPlan(names(8))
    const signals: AbortSignal[] = []
    let calls = 0
    const send: SendFn = (file, _t, _p, s) => {
      if (++calls === 1) return ok(file.name)
      signals.push(s)
      return new Promise((_, rej) => s.addEventListener("abort", () => rej(new DOMException("a", "AbortError"))))
    }
    const readEntry = vi.fn(async (zip: any, entry: any, signal: AbortSignal, budget: any) =>
      (await import("@/lib/media/zip-extract/read-entry")).readZipEntry(zip, entry, signal, budget),
    )
    const q = createUploadQueue(opts(send, { concurrency: 1, readEntry }))
    const id = q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, () => signals.length === 1)
    q.cancelGroup(id)
    const reads = readEntry.mock.calls.length
    await new Promise((r) => setTimeout(r, 30))
    expect(readEntry.mock.calls.length).toBe(reads)
    expect(signals[0].aborted).toBe(true)
    const kids = kidsOf(q)
    expect(kids.filter((k) => k.status === "done")).toHaveLength(1)
    expect(kids.filter((k) => !["done", "cancelled"].includes(k.status))).toHaveLength(0)
    expect(parentOf(q)).toMatchObject({ status: "cancelled", group: { phase: "cancelled" } })
  })

  it("au plus 2 x concurrence fichiers extraits non terminés en mémoire", async () => {
    const { f, plan } = await zipPlan(names(12))
    const gates: Array<() => void> = []
    const send: SendFn = (file) => new Promise((r) => gates.push(() => r({ status: 201, body: { id: file.name } })))
    const readEntry = vi.fn(async (zip: any, entry: any, signal: AbortSignal, budget: any) =>
      (await import("@/lib/media/zip-extract/read-entry")).readZipEntry(zip, entry, signal, budget),
    )
    const q = createUploadQueue(opts(send, { concurrency: 2, readEntry }))
    q.addZip(f, target, { folderName: "photos", plan })
    await new Promise((r) => setTimeout(r, 60))
    expect(readEntry.mock.calls.length).toBe(4)
    gates.splice(0).forEach((g) => g())
    await new Promise((r) => setTimeout(r, 60))
    expect(readEntry.mock.calls.length).toBeLessThanOrEqual(8)
    for (let i = 0; i < 40 && !groupIdle(q.snapshot()); i++) {
      gates.splice(0).forEach((g) => g())
      await new Promise((r) => setTimeout(r, 5))
    }
    expect(parentOf(q).status).toBe("done")
  })

  it("un fichier dont le flux dépasse la taille annoncée stoppe le groupe sans l'envoyer", async () => {
    const { f, plan } = await zipPlan(names(4))
    const { ZipLimitError } = await import("@/lib/media/zip-extract/read-entry")
    const real = (await import("@/lib/media/zip-extract/read-entry")).readZipEntry
    let n = 0
    const readEntry = vi.fn(async (zip: any, entry: any, signal: AbortSignal, budget: any) => {
      if (++n === 2) throw new ZipLimitError("bomb")
      return real(zip, entry, signal, budget)
    })
    const send = vi.fn<SendFn>((file) => ok(file.name))
    const q = createUploadQueue(opts(send, { concurrency: 1, readEntry }))
    q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    expect(readEntry).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledTimes(1)
    expect(parentOf(q)).toMatchObject({ status: "error", error: { kind: "too_large" }, group: { phase: "error" } })
  })

  it("retryGroup ne relance que les enfants en échec réseau ou serveur", async () => {
    const { f, plan } = await zipPlan(names(4))
    const seen: Record<string, number> = {}
    const send: SendFn = async (file) => {
      seen[file.name] = (seen[file.name] ?? 0) + 1
      if (file.name === "f0.png" && seen[file.name] === 1) throw new Error("net")
      if (file.name === "f1.png") return { status: 500, body: {} }
      if (file.name === "f2.png") return { status: 415, body: {} }
      return ok(file.name)
    }
    const q = createUploadQueue(opts(send))
    const id = q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    expect(parentOf(q).group).toMatchObject({ done: 1, failed: 3 })
    q.retryGroup(id)
    await settle(q, (s) => groupIdle(s) && s.filter((i) => i.groupId && i.status === "error").length <= 2)
    expect(seen["f0.png"]).toBe(2)
    expect(seen["f1.png"]).toBe(2)
    expect(seen["f2.png"]).toBe(1)
    expect(seen["f3.png"]).toBe(1)
    expect(kidsOf(q).find((k) => k.name === "f0.png")!.status).toBe("done")
  })

  it("clearFinished retire le parent et ses enfants terminés ensemble", async () => {
    const { f, plan } = await zipPlan(names(3))
    const q = createUploadQueue(opts((file) => ok(file.name)))
    q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, groupIdle)
    expect(q.snapshot()).toHaveLength(4)
    expect(q.clearFinished()).toBe(4)
    expect(q.snapshot()).toHaveLength(0)
  })

  it("clearFinished garde les enfants terminés d'un groupe encore actif", async () => {
    const { f, plan } = await zipPlan(names(3))
    let n = 0
    const send: SendFn = (file) => (++n === 1 ? ok(file.name) : new Promise(() => {}))
    const q = createUploadQueue(opts(send, { concurrency: 1 }))
    q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, (s) => s.some((i) => i.groupId && i.status === "done"))
    expect(q.clearFinished()).toBe(0)
  })

  it("un doublon (SHA-256) enfant reste résoluble et l'agrégat se termine", async () => {
    const { f, plan } = await zipPlan(names(2))
    const fetchDuplicates = async (sums: string[]): Promise<Record<string, DuplicateInfo>> =>
      sums.includes("sum-f0.png") ? { "sum-f0.png": { id: "old", filename: "f0.png", spaceName: "D", thumbnailUrl: null } } : {}
    const send = vi.fn<SendFn>((file) => ok(file.name))
    const q = createUploadQueue({ ...opts(send), fetchDuplicates })
    q.addZip(f, target, { folderName: "photos", plan })
    await settle(q, (s) => s.some((i) => i.status === "duplicate"))
    const dup = kidsOf(q).find((k) => k.status === "duplicate")!
    expect(parentOf(q).status).toBe("uploading")
    q.resolveDuplicate(dup.id, "reuse")
    await settle(q, groupIdle)
    expect(parentOf(q)).toMatchObject({ status: "done", group: { done: 2 } })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("non-régression : add(files) inchangé, sans ligne parent", async () => {
    const q = createUploadQueue({ send: (f) => ok(f.name), hash, fetchDuplicates: noDups })
    q.add([file("a.png")], target)
    await settle(q, idle)
    expect(q.snapshot()).toHaveLength(1)
    expect(q.snapshot()[0].kind).toBeUndefined()
  })
})
