import { MAX_UPLOAD_BYTES, VIDEO_MAX_UPLOAD_BYTES, maxUploadBytesFor } from "@/lib/media/upload-limits"
import {
  discardLargeUpload,
  fetchMultipartConfig,
  fingerprint,
  uploadLargeFile,
  type LargeHooks,
  type LargeResult,
  type LargeTarget,
  type MultipartConfig,
} from "./multipart-upload"
import type JSZip from "jszip"
import { createFolderTree, type FolderCreateError } from "@/lib/media/zip-extract/create-folders"
import type { ZipInspection } from "@/lib/media/zip-extract/inspect-zip"
import { ZipLimitError, mimeForName, readZipEntry } from "@/lib/media/zip-extract/read-entry"

export type UploadStatus = "queued" | "hashing" | "uploading" | "paused" | "done" | "duplicate" | "error" | "cancelled"
export type UploadErrorKind = "format" | "too_large" | "network" | "quota" | "forbidden" | "server" | "interrupted" | "rate_limited"

export const DUPLICATE_BATCH = 20
/** Au-delà, le fichier n'est pas haché (mémoire) : pas de test de doublon, envoi direct. */
export const HASH_MAX_BYTES = MAX_UPLOAD_BYTES

export type DuplicateInfo = { id: string; filename: string; spaceName: string; thumbnailUrl: string | null }

export type UploadItem = {
  id: string
  name: string
  size: number
  status: UploadStatus
  progress: number
  /** Données seules : le texte est traduit à l'affichage (upload-item-row). */
  error?: { kind: UploadErrorKind; limitMb?: number; ext?: string }
  mediaId?: string
  /** Média existant proposé en remplacement (statut duplicate). */
  duplicateOf?: DuplicateInfo
  /** Vrai quand le média existant a été réutilisé sans envoi. */
  reused?: boolean
  /** Envoi direct par parts (vidéo au-delà du seuil classique). */
  large?: boolean
  /** Empreinte de reprise (rapprochement avec un envoi mémorisé). */
  resumeKey?: string
  partsDone?: number
  partsTotal?: number
  /** Octets par seconde et secondes restantes, estimés sur l'envoi en cours. */
  speed?: number
  etaSec?: number
  /** Instant (ms) du prochain nouvel essai après une coupure réseau. */
  retryAt?: number
  /** Assemblage et vérification côté serveur. */
  verifying?: boolean
  /** "zip_group" : ligne parent agrégée d'un zip extrait (jamais envoyée elle-même). */
  kind?: "file" | "zip_group"
  /** Enfant d'un groupe : identifiant de la ligne parent. */
  groupId?: string
  group?: ZipGroupState
}

export type ZipGroupPhase = "folders" | "extracting" | "done" | "partial" | "error" | "cancelled"
export type ZipGroupState = { total: number; done: number; failed: number; folderName: string; folderId?: string; phase: ZipGroupPhase }
export type ZipPlan = Extract<ZipInspection, { ok: true }>

export type UploadTarget = { spaceId: string | null; folderId: string | null; tags: string[] }

export type SendResult = { status: number; body: Record<string, unknown>; /** Secondes demandées par `Retry-After` (429). */ retryAfter?: number }
export type SendFn = (
  file: File,
  target: UploadTarget,
  onProgress: (ratio: number) => void,
  signal: AbortSignal,
) => Promise<SendResult>

export type LargeUploadFn = (file: File, target: LargeTarget, hooks: LargeHooks) => Promise<LargeResult>

export type UploadQueueOptions = {
  /** Identifiant utilisateur : sans lui, pas de reprise mémorisée après rechargement. */
  userId?: string
  largeUpload?: LargeUploadFn
  getConfig?: () => Promise<MultipartConfig | null>
  discardLarge?: (file: File) => Promise<void>
  concurrency?: number
  send?: SendFn
  /** Attente interrompable avant une reprise après 429 ; injectable pour les tests. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  hash?: (file: File) => Promise<string>
  fetchDuplicates?: (checksums: string[]) => Promise<Record<string, DuplicateInfo>>
  /** Ouverture du zip source (annuaire seul) ; injectable pour les tests. */
  loadZip?: (file: File) => Promise<JSZip>
  /** Décompression d'UNE entrée ; injectable pour les tests. */
  readEntry?: typeof readZipEntry
  createFolders?: typeof createFolderTree
}

export type UploadQueue = {
  add(files: File[], target: UploadTarget): void
  /** Extrait un zip fichier par fichier dans un nouveau dossier ; renvoie l'id de la ligne parent. */
  addZip(file: File, target: UploadTarget, opts: { folderName: string; plan: ZipPlan }): string
  cancelGroup(id: string): void
  retryGroup(id: string): void
  cancel(id: string): void
  retry(id: string): void
  pause(id: string): void
  resume(id: string): void
  resolveDuplicate(id: string, choice: "reuse" | "upload"): void
  clearFinished(): number
  /** Retire une ligne terminée, en erreur ou annulée ; sans effet sur un envoi actif. */
  remove(id: string): boolean
  subscribe(listener: () => void): () => void
  snapshot(): UploadItem[]
}

export function extensionOf(name: string): string {
  const i = name.lastIndexOf(".")
  return i > 0 ? name.slice(i) : ""
}

export async function sha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  const digest = await crypto.subtle.digest("SHA-256", buf)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

export const sendWithXhr: SendFn = (file, target, onProgress, signal) =>
  new Promise((resolve, reject) => {
    const form = new FormData()
    form.append("file", file)
    if (target.spaceId) form.append("spaceId", target.spaceId)
    if (target.folderId) form.append("folderId", target.folderId)
    for (const t of target.tags) form.append("tags", t)
    const xhr = new XMLHttpRequest()
    xhr.open("POST", "/api/media")
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(xhr.responseText) as Record<string, unknown>
      } catch {
        /* corps non JSON */
      }
      const ra = Number(xhr.getResponseHeader("Retry-After"))
      resolve({ status: xhr.status, body, retryAfter: Number.isFinite(ra) && ra > 0 ? ra : undefined })
    }
    xhr.onerror = () => reject(new Error("network"))
    xhr.onabort = () => reject(new DOMException("aborted", "AbortError"))
    signal.addEventListener("abort", () => xhr.abort())
    xhr.send(form)
  })

async function defaultFetchDuplicates(checksums: string[]): Promise<Record<string, DuplicateInfo>> {
  const res = await fetch("/api/media/duplicates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ checksums }),
  })
  if (!res.ok) return {}
  const data = (await res.json()) as { duplicates?: Record<string, DuplicateInfo> }
  return data.duplicates ?? {}
}

type Entry = {
  item: UploadItem
  file: File
  target: UploadTarget
  controller?: AbortController
  /** Fichier qui dépasse le seuil classique : envoi par parts. */
  large?: boolean
  groupId?: string
  /** Index dans plan.entries (enfant de groupe). */
  zipIndex?: number
  /** Ligne sans fichier réel (entrée non extraite) : à ré-extraire pour un nouvel essai. */
  placeholder?: boolean
  released?: boolean
}

type Group = {
  id: string
  parent: Entry
  plan: ZipPlan
  target: UploadTarget
  controller: AbortController
  budget: { total: number }
  phase: ZipGroupPhase
  folderName: string
  folderId?: string
  byPath?: Map<string, string>
  /** Arbre de dossiers entièrement créé (sinon un réessai reprend l'arbre partiel). */
  treeDone?: boolean
  producing: boolean
  /** Échec qui arrête le groupe (dossier, archive hostile, lecture) : état final "error". */
  fatal: boolean
  errorKind?: UploadErrorKind
}

const FINAL: UploadStatus[] = ["done", "error", "cancelled"]
const isFinal = (e: Entry) => FINAL.includes(e.item.status)
const FOLDER_ERRORS: Record<FolderCreateError["kind"], UploadErrorKind> = {
  forbidden: "forbidden",
  conflict: "server",
  network: "network",
  server: "server",
}

async function defaultLoadZip(file: File): Promise<JSZip> {
  const { loadZipArchive } = await import("@/lib/media/zip-extract/inspect-zip")
  return loadZipArchive(file)
}

/** Message d'erreur du client multipart vers le type d'erreur de la file. */
const LARGE_ERRORS: Record<string, UploadErrorKind> = {
  quota: "quota",
  too_large: "too_large",
  disabled: "too_large",
  invalid: "format",
  network: "interrupted",
}

/** Reprises après 429 : nombre d'essais supplémentaires et attente maximale par essai. */
const RATE_LIMIT_RETRIES = 5
const RATE_LIMIT_MAX_WAIT_S = 60

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(resolve, ms)
    signal.addEventListener("abort", () => {
      clearTimeout(timer)
      resolve()
    })
  })

export function createUploadQueue(opts: UploadQueueOptions = {}): UploadQueue {
  const concurrency = opts.concurrency ?? 3
  const send = opts.send ?? sendWithXhr
  const sleep = opts.sleep ?? defaultSleep
  const hash = opts.hash ?? sha256Hex
  const fetchDuplicates = opts.fetchDuplicates ?? defaultFetchDuplicates
  const largeDeps = { userId: opts.userId }
  const largeUpload: LargeUploadFn = opts.largeUpload ?? ((f, t, h) => uploadLargeFile(f, t, h, largeDeps))
  const discardLarge = opts.discardLarge ?? ((f: File) => discardLargeUpload(f, largeDeps))
  let configPromise: Promise<MultipartConfig | null> | null = null
  const getConfig = () => (configPromise ??= (opts.getConfig ?? (() => fetchMultipartConfig()))())

  const entries: Entry[] = []
  const listeners = new Set<() => void>()
  let seq = 0
  let active = 0
  let quotaStop = false
  let cache: UploadItem[] = []
  const loadZip = opts.loadZip ?? defaultLoadZip
  const readEntry = opts.readEntry ?? readZipEntry
  const createFolders = opts.createFolders ?? createFolderTree
  const groups = new Map<string, Group>()
  const waiters = new Set<() => void>()
  /** Un seul groupe extrait à la fois (mémoire) : chaque groupe attend la fin du précédent. */
  let produceTail: Promise<void> = Promise.resolve()

  const kidsOf = (g: Group) => entries.filter((x) => x.groupId === g.id)

  /** Recalcule la ligne parent d'après ses enfants ; passe l'état final quand tout est terminé. */
  const refreshGroup = (g: Group) => {
    const kids = kidsOf(g)
    const done = kids.filter((k) => k.item.status === "done").length
    const failed = kids.filter((k) => k.item.status === "error").length
    const cancelled = kids.filter((k) => k.item.status === "cancelled").length
    const settled = !g.producing && kids.every(isFinal)
    if (g.phase !== "cancelled" && settled && (g.phase === "extracting" || g.phase === "folders" || g.fatal)) {
      g.phase = g.fatal ? "error" : failed > 0 || cancelled > 0 ? "partial" : "done"
    }
    const total = g.plan.entries.length
    const progress = g.phase === "done" ? 1 : kids.reduce((n, k) => n + (k.item.status === "done" ? 1 : k.item.progress), 0) / Math.max(total, 1)
    const status: UploadStatus =
      g.phase === "done" ? "done" : g.phase === "cancelled" ? "cancelled" : g.phase === "error" || g.phase === "partial" ? "error" : "uploading"
    g.parent.item = {
      ...g.parent.item,
      status,
      progress,
      error: status === "error" && g.errorKind ? { kind: g.errorKind } : undefined,
      group: { total, done, failed, folderName: g.folderName, folderId: g.folderId, phase: g.phase },
    }
  }

  const notify = () => {
    for (const e of entries) {
      // Un enfant terminé n'a plus besoin de son Blob : on le libère.
      if (e.groupId && !e.released && (e.item.status === "done" || e.item.status === "cancelled")) {
        e.file = new File([], e.item.name)
        e.released = true
      }
    }
    for (const g of groups.values()) refreshGroup(g)
    const ordered: Entry[] = []
    for (const e of entries) {
      if (e.groupId) continue
      ordered.push(e)
      const g = groups.get(e.item.id)
      if (g) ordered.push(...kidsOf(g))
    }
    cache = ordered.map((e) => ({ ...e.item }))
    listeners.forEach((l) => l())
    waiters.forEach((w) => w())
  }

  const fail = (e: Entry, kind: UploadErrorKind, extra: { limitMb?: number; ext?: string } = {}) => {
    e.item = { ...e.item, status: "error", error: { kind, ...extra } }
  }
  const limitMbOf = (e: Entry) => Math.round(maxUploadBytesFor(e.file) / (1024 * 1024))

  const stopForQuota = () => {
    quotaStop = true
    for (const e of entries) if (e.item.status === "queued") fail(e, "quota")
  }

  const run = async (e: Entry) => {
    active++
    const controller = new AbortController()
    e.controller = controller
    // Envoi par parts repris : on garde la progression acquise (les parts reçues sont conservées).
    e.item = { ...e.item, status: "uploading", progress: e.large ? e.item.progress : 0, error: undefined }
    notify()
    if (e.large) {
      await runLarge(e, controller)
      return
    }
    const onProgress = (r: number) => {
      if (e.item.status !== "uploading") return
      e.item = { ...e.item, progress: r }
      notify()
    }
    try {
      let res = await send(e.file, e.target, onProgress, controller.signal)
      // 429 : reprise différée selon Retry-After, nombre d'essais borné.
      for (let n = 0; res.status === 429 && n < RATE_LIMIT_RETRIES; n++) {
        const waitS = Math.min(res.retryAfter ?? 2 ** (n + 1), RATE_LIMIT_MAX_WAIT_S)
        await sleep(waitS * 1000, controller.signal)
        if (controller.signal.aborted || (e.item.status as UploadStatus) === "cancelled") return
        res = await send(e.file, e.target, onProgress, controller.signal)
      }
      if (e.item.status === "cancelled") return
      if (res.status >= 200 && res.status < 300) {
        e.item = { ...e.item, status: "done", progress: 1, mediaId: String(res.body.id ?? "") }
      } else if (res.status === 507) {
        fail(e, "quota")
        stopForQuota()
      } else if (res.status === 413) fail(e, "too_large", { limitMb: limitMbOf(e) })
      else if (res.status === 415 || res.status === 400) fail(e, "format", { ext: extensionOf(e.item.name) || undefined })
      else if (res.status === 403) fail(e, "forbidden")
      else if (res.status === 429) fail(e, "rate_limited")
      else fail(e, "server")
    } catch (err) {
      if (e.item.status === "cancelled") return
      if ((err as Error)?.name === "AbortError") e.item = { ...e.item, status: "cancelled" }
      else fail(e, "network")
    } finally {
      active--
      if (e.controller === controller) e.controller = undefined
      notify()
      pump()
    }
  }

  const runLarge = async (e: Entry, controller: AbortController) => {
    const t0 = Date.now()
    let base: number | null = null
    try {
      const res = await largeUpload(
        e.file,
        { spaceId: e.target.spaceId, folderId: e.target.folderId, tags: e.target.tags },
        {
          signal: controller.signal,
          onProgress: (sent, total) => {
            if (e.item.status !== "uploading") return
            base ??= sent
            const secs = (Date.now() - t0) / 1000
            const speed = secs >= 1 ? (sent - base) / secs : undefined
            e.item = {
              ...e.item,
              progress: total > 0 ? sent / total : 0,
              speed,
              etaSec: speed && speed > 0 ? Math.ceil((total - sent) / speed) : undefined,
            }
            notify()
          },
          onPart: (done, total) => {
            e.item = { ...e.item, partsDone: done, partsTotal: total }
            notify()
          },
          onRetry: (info) => {
            if (e.item.status !== "uploading") return
            e.item = { ...e.item, retryAt: info ? Date.now() + info.delayMs : undefined }
            notify()
          },
          onVerify: () => {
            e.item = { ...e.item, verifying: true, speed: undefined, etaSec: undefined }
            notify()
          },
        },
      )
      if (e.item.status === "cancelled" || e.item.status === "paused") return
      if (res.ok) {
        e.item = { ...e.item, status: "done", progress: 1, mediaId: res.mediaId }
      } else if (res.reason === "aborted") {
        e.item = { ...e.item, status: "cancelled" }
      } else {
        const kind = LARGE_ERRORS[res.reason] ?? "server"
        fail(e, kind, kind === "too_large" ? { limitMb: Math.round(VIDEO_MAX_UPLOAD_BYTES / (1024 * 1024)) } : {})
        if (res.reason === "quota") stopForQuota()
      }
    } catch {
      if (e.item.status !== "cancelled" && e.item.status !== "paused") fail(e, "interrupted")
    } finally {
      e.item = { ...e.item, retryAt: undefined, verifying: undefined, speed: undefined, etaSec: undefined }
      active--
      if (e.controller === controller) e.controller = undefined
      notify()
      pump()
    }
  }

  /** Fichier vidéo au-delà du seuil classique : décision d'après la config serveur. */
  const classifyLarge = async (e: Entry) => {
    const cfg = await getConfig()
    if (e.item.status !== "hashing") return
    if (cfg?.enabled && e.file.size <= cfg.maxBytes) {
      e.large = true
      e.item = {
        ...e.item,
        status: "queued",
        large: true,
        resumeKey: opts.userId ? fingerprint(opts.userId, e.file) : undefined,
      }
    } else {
      fail(e, "too_large", { limitMb: Math.round((cfg?.enabled ? cfg.maxBytes : VIDEO_MAX_UPLOAD_BYTES) / (1024 * 1024)) })
    }
    notify()
    pump()
  }

  const pump = () => {
    while (active < concurrency) {
      const next = entries.find((e) => e.item.status === "queued")
      if (!next) return
      void run(next)
    }
  }

  const prepare = async (batch: Entry[]) => {
    const flush = async (chunk: { e: Entry; sum: string }[]) => {
      let dups: Record<string, DuplicateInfo> = {}
      try {
        dups = await fetchDuplicates([...new Set(chunk.map((c) => c.sum))])
      } catch {
        /* test de doublon indisponible : envoi direct */
      }
      for (const { e, sum } of chunk) {
        if (e.item.status !== "hashing") continue
        const d = dups[sum]
        e.item = d ? { ...e.item, status: "duplicate", duplicateOf: d } : { ...e.item, status: "queued" }
        if (quotaStop && e.item.status === "queued") fail(e, "quota")
      }
      notify()
      pump()
    }

    let chunk: { e: Entry; sum: string }[] = []
    for (const e of batch) {
      if (e.item.status !== "hashing") continue
      try {
        chunk.push({ e, sum: await hash(e.file) })
      } catch {
        /* sans somme : pas de test de doublon, envoi direct */
        if (e.item.status === "hashing") e.item = { ...e.item, status: "queued" }
        notify()
        pump()
      }
      if (chunk.length >= DUPLICATE_BATCH) {
        const full = chunk
        chunk = []
        await flush(full)
      }
    }
    if (chunk.length > 0) await flush(chunk)
    for (const e of batch) if (e.item.status === "hashing") e.item = { ...e.item, status: "queued" }
    notify()
    pump()
  }

  const enqueue = (files: File[], target: UploadTarget, meta: { groupId?: string; zipIndex?: number } = {}) => {
      const batch: Entry[] = []
      for (const file of files) {
        const e: Entry = {
          file,
          target,
          ...meta,
          item: { id: `u${++seq}`, name: file.name, size: file.size, status: "hashing", progress: 0, groupId: meta.groupId },
        }
        entries.push(e)
        if (file.size > maxUploadBytesFor(file) && file.type.startsWith("video/")) {
          e.item = { ...e.item, status: "hashing" }
          void classifyLarge(e)
        } else if (file.size > maxUploadBytesFor(file)) fail(e, "too_large", { limitMb: limitMbOf(e) })
        else if (file.size > HASH_MAX_BYTES) e.item = { ...e.item, status: "queued" }
        else batch.push(e)
      }
      notify()
      pump()
      void prepare(batch)
  }

  /** Ligne enfant sans fichier réel (erreur d'extraction ou arrêt pour quota). */
  const addPlaceholder = (g: Group, idx: number, kind: UploadErrorKind, extra: { limitMb?: number } = {}) => {
    const pe = g.plan.entries[idx]
    const e: Entry = {
      file: new File([], pe.name),
      target: g.target,
      groupId: g.id,
      zipIndex: idx,
      placeholder: true,
      item: { id: `u${++seq}`, name: pe.name, size: pe.size, status: "error", progress: 0, groupId: g.id, error: { kind, ...extra } },
    }
    entries.push(e)
  }

  const waitFor = (pred: () => boolean, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (signal.aborted || pred()) {
          waiters.delete(check)
          signal.removeEventListener("abort", check)
          resolve()
        }
      }
      signal.addEventListener("abort", check)
      waiters.add(check)
      check()
    })

  /** Extrait les entrées une à une (jamais plus de 2 x concurrence en mémoire non terminées). */
  const produce = async (g: Group, order: number[]) => {
    const signal = g.controller.signal
    const zip = await loadZip(g.parent.file)
    const cap = concurrency * 2
    const inFlight = () => kidsOf(g).filter((k) => !isFinal(k) && k.item.status !== "duplicate").length
    const dups = () => kidsOf(g).filter((k) => k.item.status === "duplicate").length
    for (let i = 0; i < order.length; i++) {
      await waitFor(() => inFlight() < cap && dups() < DUPLICATE_BATCH, signal)
      if (signal.aborted) return
      if (quotaStop) {
        for (const idx of order.slice(i)) addPlaceholder(g, idx, "quota")
        g.errorKind = "quota"
        return
      }
      const idx = order[i]
      let file: File
      try {
        file = await readEntry(zip, g.plan.entries[idx], signal, g.budget)
      } catch (err) {
        if (signal.aborted || (err as Error)?.name === "AbortError") return
        if (err instanceof ZipLimitError) {
          addPlaceholder(g, idx, "too_large", {
            limitMb: Math.round(maxUploadBytesFor({ type: mimeForName(g.plan.entries[idx].name) }) / (1024 * 1024)),
          })
          g.fatal = true
          g.errorKind = "too_large"
          return
        }
        addPlaceholder(g, idx, "server")
        notify()
        continue
      }
      if (signal.aborted) return
      const dirKey = g.plan.entries[idx].dirPath.join("/")
      enqueue([file], { ...g.target, folderId: g.byPath?.get(dirKey) ?? g.folderId ?? null }, { groupId: g.id, zipIndex: idx })
    }
  }

  const runGroup = async (g: Group, order: number[]) => {
    const signal = g.controller.signal
    g.producing = true
    try {
      if (!g.treeDone) {
        g.phase = "folders"
        notify()
        const resume = g.folderId && g.byPath ? { rootId: g.folderId, rootName: g.folderName, byPath: g.byPath } : undefined
        const tree = await createFolders({ parentId: g.target.folderId, rootName: g.folderName }, g.plan.folders, {
          signal,
          resume,
          onProgress: (p) => {
            g.folderId = p.rootId
            g.folderName = p.rootName
            g.byPath = p.byPath
          },
        })
        g.folderId = tree.rootId
        g.folderName = tree.rootName
        g.byPath = tree.byPath
        g.treeDone = true
      }
      if (signal.aborted) return
      g.phase = "extracting"
      notify()
      const previous = produceTail
      let release!: () => void
      produceTail = new Promise<void>((r) => (release = r))
      try {
        await previous
        if (signal.aborted) return
        await produce(g, order)
      } finally {
        release()
      }
    } catch (err) {
      if (!signal.aborted && (err as Error)?.name !== "AbortError") {
        g.fatal = true
        g.errorKind = (err as FolderCreateError)?.name === "FolderCreateError" ? FOLDER_ERRORS[(err as FolderCreateError).kind] : "format"
      }
    } finally {
      g.producing = false
      notify()
    }
  }

  const retryGroup = (id: string) => {
    const g = groups.get(id)
    if (!g || g.parent.item.status !== "error") return
    quotaStop = false
    g.fatal = false
    g.errorKind = undefined
    g.budget = { total: 0 }
    const order: number[] = []
    for (const k of kidsOf(g)) {
      if (k.item.status !== "error" || !["network", "interrupted", "server", "quota", "rate_limited"].includes(k.item.error?.kind ?? "")) continue
      if (k.placeholder && k.zipIndex !== undefined) {
        order.push(k.zipIndex)
        entries.splice(entries.indexOf(k), 1)
      } else {
        k.item = { ...k.item, status: "queued", error: undefined, progress: k.large ? k.item.progress : 0 }
      }
    }
    // Index sans aucun enfant (erreur fatale en cours d'extraction, dossiers non créés) : repris aussi.
    const covered = new Set(kidsOf(g).map((k) => k.zipIndex))
    g.plan.entries.forEach((_, i) => {
      if (!covered.has(i) && !order.includes(i)) order.push(i)
    })
    order.sort((a, b) => a - b)
    g.phase = g.treeDone ? "extracting" : "folders"
    g.producing = true
    notify()
    pump()
    void runGroup(g, order)
  }

  const cancelGroup = (id: string) => {
    const g = groups.get(id)
    if (!g || ["done", "cancelled"].includes(g.phase)) return
    g.controller.abort("cancel")
    g.phase = "cancelled"
    for (const k of kidsOf(g)) api.cancel(k.item.id)
    notify()
  }

  const removeGroup = (id: string) => {
    for (let i = entries.length - 1; i >= 0; i--) if (entries[i].groupId === id) entries.splice(i, 1)
    groups.delete(id)
  }

  const api: UploadQueue = {
    add(files, target) {
      quotaStop = false
      enqueue(files, target)
    },
    addZip(file, target, zopts) {
      quotaStop = false
      const id = `u${++seq}`
      const parent: Entry = {
        file,
        target,
        item: { id, name: file.name, size: file.size, status: "uploading", progress: 0, kind: "zip_group" },
      }
      entries.push(parent)
      const g: Group = {
        id,
        parent,
        plan: zopts.plan,
        target,
        controller: new AbortController(),
        budget: { total: 0 },
        phase: "folders",
        folderName: zopts.folderName,
        producing: true,
        fatal: false,
      }
      groups.set(id, g)
      notify()
      void runGroup(g, zopts.plan.entries.map((_, i) => i))
      return id
    },
    cancelGroup,
    retryGroup,
    cancel(id) {
      if (groups.has(id)) return cancelGroup(id)
      const e = entries.find((x) => x.item.id === id)
      if (!e || ["done", "cancelled"].includes(e.item.status)) return
      if (e.item.status === "error" && !(e.large && e.item.error?.kind === "interrupted")) return
      const wasIdle = !e.controller
      e.item = { ...e.item, status: "cancelled", error: undefined }
      e.controller?.abort("cancel")
      // Envoi par parts en pause ou interrompu : rien ne tourne, on supprime côté serveur.
      if (e.large && wasIdle) void discardLarge(e.file)
      notify()
    },
    retry(id) {
      if (groups.has(id)) return retryGroup(id)
      const e = entries.find((x) => x.item.id === id)
      if (!e || e.item.status !== "error" || !["network", "interrupted"].includes(e.item.error?.kind ?? "")) return
      e.item = { ...e.item, status: "queued", error: undefined, progress: e.large ? e.item.progress : 0 }
      notify()
      pump()
    },
    pause(id) {
      const e = entries.find((x) => x.item.id === id)
      if (!e || !e.large || e.item.status !== "uploading") return
      e.item = { ...e.item, status: "paused", retryAt: undefined, speed: undefined, etaSec: undefined }
      e.controller?.abort("pause")
      notify()
    },
    resume(id) {
      const e = entries.find((x) => x.item.id === id)
      if (!e || e.item.status !== "paused") return
      e.item = { ...e.item, status: "queued" }
      notify()
      pump()
    },
    resolveDuplicate(id, choice) {
      const e = entries.find((x) => x.item.id === id)
      if (!e || e.item.status !== "duplicate") return
      if (choice === "reuse") {
        e.item = { ...e.item, status: "done", progress: 1, reused: true, mediaId: e.item.duplicateOf?.id }
      } else {
        e.item = { ...e.item, status: "queued" }
      }
      notify()
      pump()
    },
    clearFinished() {
      let removed = 0
      for (let i = entries.length - 1; i >= 0; i--) {
        const e = entries[i]
        if (!isFinal(e)) continue
        // Un enfant ne part qu'avec son parent, une fois le groupe terminé.
        if (e.groupId && groups.has(e.groupId) && !isFinal(groups.get(e.groupId)!.parent)) continue
        entries.splice(i, 1)
        if (groups.has(e.item.id)) groups.delete(e.item.id)
        removed++
      }
      if (removed > 0) notify()
      return removed
    },
    remove(id) {
      const i = entries.findIndex((x) => x.item.id === id)
      if (i < 0 || !isFinal(entries[i])) return false
      const gid = entries[i].groupId
      if (gid && groups.has(gid) && !isFinal(groups.get(gid)!.parent)) return false
      if (groups.has(id)) removeGroup(id)
      else entries.splice(i, 1)
      notify()
      return true
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot: () => cache,
  }
  return api
}
