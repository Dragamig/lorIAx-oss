// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react"
import { toast } from "sonner"
import { intlMock } from "./test-fixtures"
import { UploadGroupRow } from "./upload-group-row"
import { UploadTray } from "./upload-tray"
import { ClearFinishedButton } from "./clear-finished-button"
import { useBatchToast } from "./use-upload-queue"
import { toRows } from "./upload-groups"
import type { UploadItem, UploadQueue, ZipGroupPhase } from "./upload-queue"

vi.mock("next-intl", () => intlMock())
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

afterEach(cleanup)
beforeEach(() => {
  vi.mocked(toast).mockClear()
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
})

const parent = (phase: ZipGroupPhase, over: Partial<UploadItem> = {}, g: Record<string, unknown> = {}): UploadItem => ({
  id: "g1",
  name: "archive.zip",
  size: 100,
  status: phase === "done" ? "done" : phase === "partial" || phase === "error" ? "error" : phase === "cancelled" ? "cancelled" : "uploading",
  progress: phase === "done" ? 1 : 0.5,
  kind: "zip_group",
  group: { total: 42, done: 21, failed: 0, folderName: "Archive", folderId: "f9", phase, ...g },
  ...over,
})
const kid = (i: number, status: UploadItem["status"], over: Partial<UploadItem> = {}): UploadItem => ({
  id: `k${i}`,
  name: `f${i}.png`,
  size: 1,
  status,
  progress: status === "done" ? 1 : 0,
  groupId: "g1",
  ...over,
})
const mkQueue = (items: UploadItem[] = []) => {
  const listeners = new Set<() => void>()
  const q = {
    cancelGroup: vi.fn(),
    retryGroup: vi.fn(),
    remove: vi.fn(() => true),
    clearFinished: vi.fn(() => 0),
    resolveDuplicate: vi.fn(),
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
    snapshot: () => items,
    set(next: UploadItem[]) {
      items = next
      listeners.forEach((l) => l())
    },
  }
  return q as unknown as UploadQueue & typeof q
}

describe("UploadGroupRow", () => {
  it("agrège done/total/pct avec une barre de progression", () => {
    render(<UploadGroupRow item={parent("extracting")} queue={mkQueue()}>{[kid(1, "done")]}</UploadGroupRow>)
    expect(screen.getByText("Extraction de archive.zip")).toBeTruthy()
    expect(screen.getByText("21 sur 42 fichiers, 50 %")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50")
  })

  it("terminé : texte final et pas de barre", () => {
    render(<UploadGroupRow item={parent("done", {}, { done: 42 })} queue={mkQueue()}>{[]}</UploadGroupRow>)
    expect(screen.getByText("Extraction de archive.zip terminée")).toBeTruthy()
    expect(screen.getByText("42 fichiers ajoutés dans le dossier Archive")).toBeTruthy()
    expect(screen.queryByRole("progressbar")).toBeNull()
  })

  it("réussite partielle : alerte, barre rouge, Réessayer relance retryGroup", () => {
    const q = mkQueue()
    render(
      <UploadGroupRow item={parent("partial", {}, { done: 39, failed: 3 })} queue={q}>
        {[kid(1, "error", { error: { kind: "network" } })]}
      </UploadGroupRow>,
    )
    expect(screen.getByRole("alert").textContent).toBe("39 fichiers ajoutés, 3 en échec")
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }))
    expect(q.retryGroup).toHaveBeenCalledWith("g1")
  })

  it("Réessayer désactivé avec raison quand aucun enfant n'est relançable", () => {
    render(
      <UploadGroupRow item={parent("partial", {}, { done: 39, failed: 1 })} queue={mkQueue()}>
        {[kid(1, "error", { error: { kind: "format", ext: "exe" } })]}
      </UploadGroupRow>,
    )
    expect((screen.getByRole("button", { name: "Réessayer" }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText("Aucun fichier en échec à relancer", { selector: "[role=tooltip]" })).toBeTruthy()
  })

  it("Annuler l'extraction appelle cancelGroup, nomme le zip et annonce sans action Annuler", () => {
    const q = mkQueue()
    render(<UploadGroupRow item={parent("extracting")} queue={q}>{[]}</UploadGroupRow>)
    fireEvent.click(screen.getByRole("button", { name: "Annuler l'extraction de archive.zip" }))
    expect(q.cancelGroup).toHaveBeenCalledWith("g1")
    expect(vi.mocked(toast).mock.calls[0]).toEqual(["Extraction de archive.zip annulée"])
  })

  it("dépliable au clavier (aria-expanded), replié par défaut au-delà de 50 enfants", () => {
    const many = Array.from({ length: 51 }, (_, i) => kid(i, "done"))
    render(<UploadGroupRow item={parent("extracting")} queue={mkQueue()}>{many}</UploadGroupRow>)
    const toggle = screen.getByRole("button", { name: "Déplier les fichiers" })
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByLabelText("Fichiers extraits")).toBeNull()
    fireEvent.click(toggle)
    const list = screen.getByLabelText("Fichiers extraits")
    expect(list.getAttribute("tabindex")).toBe("0")
    expect(within(list).getAllByRole("listitem")).toHaveLength(51)
  })

  it("liste dépliée par défaut en dessous de 50 enfants, avec la raison des échecs", () => {
    render(
      <UploadGroupRow item={parent("partial", {}, { done: 1, failed: 1 })} queue={mkQueue()}>
        {[kid(1, "done"), kid(2, "error", { error: { kind: "format", ext: "exe" } })]}
      </UploadGroupRow>,
    )
    expect(screen.getByText("Format exe non accepté")).toBeTruthy()
  })

  it("doublon d'un enfant résoluble", () => {
    const q = mkQueue()
    render(<UploadGroupRow item={parent("extracting")} queue={q}>{[kid(1, "duplicate")]}</UploadGroupRow>)
    fireEvent.click(screen.getByRole("button", { name: "Réutiliser l'existant" }))
    expect(q.resolveDuplicate).toHaveBeenCalledWith("k1", "reuse")
  })
})

describe("décompte d'un groupe", () => {
  it("toRows ne remonte que les envois de premier niveau", () => {
    const rows = toRows([parent("extracting"), kid(1, "done"), kid(2, "uploading"), { id: "x", name: "a.png", size: 1, status: "done", progress: 1 }])
    expect(rows.map((r) => r.item.id)).toEqual(["g1", "x"])
    expect(rows[0].children).toHaveLength(2)
  })

  it("le plateau compte un groupe comme un seul envoi et le liste sans enfants isolés", () => {
    const items = [parent("extracting"), ...Array.from({ length: 10 }, (_, i) => kid(i, i < 4 ? "done" : "uploading"))]
    render(<UploadTray queue={mkQueue(items)} onOpen={() => {}} />)
    expect(screen.getByText("Téléversement : 0 sur 1")).toBeTruthy()
    expect(screen.getAllByText("Extraction de archive.zip")).toHaveLength(1)
  })

  it("Vider les terminés compte un groupe terminé pour un envoi et le retire entier via la file", () => {
    const q = mkQueue([parent("done", {}, { done: 3 }), kid(1, "done"), kid(2, "done"), kid(3, "done")])
    render(<ClearFinishedButton queue={q} items={q.snapshot()} />)
    fireEvent.click(screen.getByRole("button", { name: /Vider les terminés/ }))
    expect(q.clearFinished).toHaveBeenCalled()
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1)
  })

  it("Vider désactivé avec raison quand seuls des enfants sont terminés", () => {
    const q = mkQueue([parent("extracting"), kid(1, "done")])
    render(<ClearFinishedButton queue={q} items={q.snapshot()} />)
    expect((screen.getByRole("button", { name: /Vider les terminés/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("Retirer un groupe terminé appelle remove sur le parent", () => {
    const q = mkQueue()
    render(<UploadGroupRow item={parent("done", {}, { done: 42 })} queue={q}>{[kid(1, "done")]}</UploadGroupRow>)
    fireEvent.click(screen.getByRole("button", { name: "Retirer de la liste" }))
    expect(q.remove).toHaveBeenCalledWith("g1")
  })
})

describe("useBatchToast : groupes", () => {
  const run = (q: ReturnType<typeof mkQueue>, onOpenFolder = vi.fn()) => {
    renderHook(() => useBatchToast(q, undefined, undefined, onOpenFolder))
    return onOpenFolder
  }

  it("toast de démarrage une fois, puis un seul toast de fin avec Ouvrir le dossier et Annuler", () => {
    const q = mkQueue([parent("extracting"), kid(1, "uploading")])
    const open = run(q)
    act(() => q.set([parent("extracting"), kid(1, "uploading")]))
    expect(vi.mocked(toast).mock.calls.filter((c) => String(c[0]).includes("démarrée"))).toHaveLength(1)
    const done = [parent("done", {}, { done: 2 }), kid(1, "done", { mediaId: "m1" }), kid(2, "done", { mediaId: "m2" })]
    act(() => q.set(done))
    act(() => q.set(done))
    expect(toast.success).toHaveBeenCalledTimes(1)
    const [msg, opts] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { label: string; onClick: () => void }; cancel: { label: string } }]
    expect(msg).toBe("2 fichiers ajoutés dans le dossier Archive")
    expect(opts.action.label).toBe("Ouvrir le dossier")
    opts.action.onClick()
    expect(open).toHaveBeenCalledWith("f9")
    expect(opts.cancel.label).toBe("Annuler")
  })

  it("Annuler met les médias du groupe à la corbeille", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal("fetch", fetchMock)
    const q = mkQueue()
    run(q)
    act(() => q.set([parent("done", {}, { done: 2 }), kid(1, "done", { mediaId: "m1" }), kid(2, "done", { mediaId: "m2" })]))
    const opts = vi.mocked(toast.success).mock.calls[0][1] as unknown as { cancel: { onClick: () => void } }
    opts.cancel.onClick()
    expect(fetchMock).toHaveBeenCalledWith("/api/media/batch", expect.objectContaining({ body: JSON.stringify({ action: "trash", ids: ["m1", "m2"] }) }))
    vi.unstubAllGlobals()
  })

  it("réussite partielle : toast d'erreur, jamais de faux succès", () => {
    const q = mkQueue()
    run(q)
    act(() => q.set([parent("partial", {}, { done: 39, failed: 3 }), kid(1, "done", { mediaId: "m1" }), kid(2, "error", { error: { kind: "network" } })]))
    expect(toast.success).not.toHaveBeenCalled()
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe("39 fichiers ajoutés, 3 en échec")
  })

  it("les enfants ne produisent pas de toast de lot individuel", () => {
    const q = mkQueue()
    run(q)
    act(() => q.set([parent("extracting"), kid(1, "done", { mediaId: "m1" })]))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("groupe annulé : aucun toast de fin", () => {
    const q = mkQueue()
    run(q)
    act(() => q.set([parent("cancelled"), kid(1, "done", { mediaId: "m1" })]))
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })
})
