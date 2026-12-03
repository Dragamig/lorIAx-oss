// @vitest-environment jsdom
import { StrictMode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { intlMock } from "./test-fixtures"
import { UploadDialog } from "./upload-dialog"
import type { UploadQueue } from "./upload-queue"
import { toast } from "sonner"

const inspect = vi.hoisted(() => vi.fn())
vi.mock("next-intl", () => intlMock())
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock("@/lib/media/zip-extract/inspect-zip", () => ({ inspectZip: inspect }))

afterEach(cleanup)
beforeEach(() => {
  inspect.mockReset()
  vi.mocked(toast).mockClear()
})

const plan = (over: Record<string, unknown> = {}) => ({
  ok: true,
  entries: Array.from({ length: 42 }, (_, i) => ({ path: `f${i}.png`, name: `f${i}.png`, dirPath: [], size: 10 })),
  totalBytes: 118 * 1024 ** 2,
  ignored: [],
  folders: [],
  flattenedDepth: 0,
  ...over,
})
const zip = (name = "archive.zip") => new File(["z"], name, { type: "application/zip" })
const spaces = [{ id: "s1", name: "Direction" }]
const EMPTY: never[] = []
const mkQueue = () => ({ add: vi.fn(), addZip: vi.fn(), subscribe: () => () => {}, snapshot: () => EMPTY }) as unknown as UploadQueue & { add: ReturnType<typeof vi.fn>; addZip: ReturnType<typeof vi.fn> }
const renderIt = (files: File[], queue = mkQueue(), stats: Record<string, unknown> = { percent: 10 }) => {
  render(<UploadDialog open onClose={() => {}} queue={queue} target={{ spaceId: "s1", folderId: null }} spaces={spaces} folders={[]} stats={stats as never} initialFiles={files} />)
  return queue
}
const startBtn = () => screen.getByRole("button", { name: "Téléverser" }) as HTMLButtonElement

describe("UploadDialog : zip", () => {
  it("affiche le choix, Extraire par défaut, aperçu et nom de dossier prérempli", async () => {
    inspect.mockResolvedValue(plan())
    renderIt([zip()])
    expect(screen.getAllByText("Analyse du zip en cours").length).toBeGreaterThan(0)
    expect(startBtn().disabled).toBe(true)
    const extract = (await screen.findByRole("radio", { name: "Extraire dans un dossier" })) as HTMLInputElement
    expect(extract.checked).toBe(true)
    expect((screen.getByRole("radio", { name: "Garder le zip" }) as HTMLInputElement).checked).toBe(false)
    expect(screen.getByText("42 fichiers")).toBeTruthy()
    expect((screen.getByLabelText("Nom du dossier créé") as HTMLInputElement).value).toBe("archive")
    expect(startBtn().disabled).toBe(false)
  })

  it("aucune explication permanente : l'aide est derrière un bouton ?", async () => {
    inspect.mockResolvedValue(plan())
    renderIt([zip()])
    await screen.findByRole("radio", { name: "Garder le zip" })
    const help = screen.getByRole("button", { name: "Aide : extraire ou garder le zip" })
    expect(screen.queryByText(/Extraire envoie le contenu/, { selector: "[role=tooltip]:not([hidden])" })).toBeNull()
    fireEvent.focus(help)
    expect(screen.getByText(/Extraire envoie le contenu/, { selector: "[role=tooltip]:not([hidden])" })).toBeTruthy()
  })

  it("bandeau des éléments ignorés avec détail dépliable", async () => {
    const ignored = [
      { path: "__MACOSX/a", reason: "macosx" },
      { path: ".DS_Store", reason: "dsstore" },
      { path: "installer.exe", reason: "type_refused" },
    ]
    inspect.mockResolvedValue(plan({ ignored }))
    renderIt([zip()])
    const banner = await screen.findByText("3 éléments ignorés")
    expect(banner.closest("[role=status]")).toBeTruthy()
    const toggle = screen.getByRole("button", { name: "Voir le détail des éléments ignorés" })
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByText(/installer\.exe/)).toBeTruthy()
  })

  it("plafond dépassé : alerte, Extraire désactivé, repli sur Garder", async () => {
    inspect.mockResolvedValue({ ok: false, reason: "too_many_files", files: 1240 })
    const queue = renderIt([zip("gros.zip")])
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("Extraction impossible")
    expect(alert.textContent).toContain("1240 fichiers")
    expect((screen.getByRole("radio", { name: "Extraire dans un dossier" }) as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole("radio", { name: "Garder le zip" }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(startBtn())
    expect(queue.add).toHaveBeenCalledTimes(1)
    expect(queue.addZip).not.toHaveBeenCalled()
  })

  it("zip illisible : message et repli sur Garder", async () => {
    inspect.mockResolvedValue({ ok: false, reason: "unreadable" })
    renderIt([zip()])
    expect((await screen.findByRole("alert")).textContent).toContain("Zip illisible")
    expect((screen.getByRole("radio", { name: "Garder le zip" }) as HTMLInputElement).checked).toBe(true)
  })

  it("Garder : le zip part comme un fichier ordinaire via queue.add", async () => {
    inspect.mockResolvedValue(plan())
    const z = zip()
    const queue = renderIt([z])
    fireEvent.click(await screen.findByRole("radio", { name: "Garder le zip" }))
    fireEvent.click(startBtn())
    expect(queue.add).toHaveBeenCalledWith([z], expect.objectContaining({ spaceId: "s1" }))
    expect(queue.addZip).not.toHaveBeenCalled()
  })

  it("Extraire : Envoyer appelle addZip avec le nom de dossier saisi", async () => {
    const p = plan()
    inspect.mockResolvedValue(p)
    const z = zip()
    const png = new File(["a"], "a.png", { type: "image/png" })
    const queue = renderIt([png, z])
    fireEvent.change(await screen.findByLabelText("Nom du dossier créé"), { target: { value: " Chantier " } })
    fireEvent.click(startBtn())
    expect(queue.add).toHaveBeenCalledWith([png], expect.anything())
    expect(queue.addZip).toHaveBeenCalledWith(z, expect.objectContaining({ spaceId: "s1" }), { folderName: "Chantier", plan: p })
  })

  it("nom de dossier vide ou trop long : Envoyer désactivé avec la raison", async () => {
    inspect.mockResolvedValue(plan())
    renderIt([zip()])
    const input = await screen.findByLabelText("Nom du dossier créé")
    fireEvent.change(input, { target: { value: "" } })
    expect(startBtn().disabled).toBe(true)
    expect(startBtn().parentElement?.getAttribute("title")).toBe("Indiquez un nom de dossier pour archive.zip")
    fireEvent.change(input, { target: { value: "x".repeat(201) } })
    expect(startBtn().disabled).toBe(true)
    expect(startBtn().parentElement?.getAttribute("title")).toContain("trop long")
  })

  it("quota restant insuffisant : Extraire désactivé", async () => {
    inspect.mockResolvedValue(plan())
    renderIt([zip()], mkQueue(), { percent: 90, usedBytes: 900, limitBytes: 1000 })
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("espace de stockage restant")
    expect((screen.getByRole("radio", { name: "Extraire dans un dossier" }) as HTMLInputElement).disabled).toBe(true)
  })

  it("retirer un zip affiche un toast avec Annuler qui le remet", async () => {
    inspect.mockResolvedValue(plan())
    renderIt([zip()])
    fireEvent.click(await screen.findByRole("button", { name: "Retirer archive.zip de la sélection" }))
    expect(screen.queryByTestId("zip-row")).toBeNull()
    const opts = vi.mocked(toast).mock.calls.at(-1)?.[1] as { action: { label: string; onClick: () => void } }
    expect(opts.action.label).toBe("Annuler")
    opts.action.onClick()
    await waitFor(() => expect(screen.getByTestId("zip-row")).toBeTruthy())
  })

  it("flèches du clavier : les radios sont de vrais radios nommés dans un radiogroup", async () => {
    inspect.mockResolvedValue(plan())
    renderIt([zip()])
    await screen.findByRole("radio", { name: "Garder le zip" })
    const group = screen.getByRole("radiogroup")
    expect(within(group)).toBeTruthy()
    const names = screen.getAllByRole("radio").map((r) => r.getAttribute("name"))
    expect(new Set(names).size).toBe(1)
  })

  it("plusieurs zips : un choix indépendant par zip", async () => {
    inspect.mockResolvedValue(plan())
    renderIt([zip("a.zip"), zip("b.zip")])
    const keeps = await screen.findAllByRole("radio", { name: "Garder le zip" })
    fireEvent.click(keeps[0])
    const extracts = screen.getAllByRole("radio", { name: "Extraire dans un dossier" }) as HTMLInputElement[]
    expect(extracts[0].checked).toBe(false)
    expect(extracts[1].checked).toBe(true)
  })

  it("info-bulle ou nom accessible sur chaque bouton de la sélection", async () => {
    inspect.mockResolvedValue(plan())
    renderIt([zip()])
    await screen.findByRole("radio", { name: "Garder le zip" })
    for (const b of screen.getAllByRole("button")) expect(b.getAttribute("aria-label") || b.textContent).toBeTruthy()
  })
})

describe("UploadDialog : sélecteur de fichiers", () => {
  it("garde les fichiers choisis même si le navigateur vide la liste dès que value est remis à zéro", async () => {
    inspect.mockResolvedValue(plan())
    const queue = mkQueue()
    render(<StrictMode><UploadDialog open onClose={() => {}} queue={queue} target={{ spaceId: "s1", folderId: null }} spaces={spaces} folders={[]} stats={{ percent: 10 } as never} initialFiles={[]} /></StrictMode>)
    const input = screen.getByTestId("file-input") as HTMLInputElement
    const picked = [zip("choisi.zip")]
    const live = { get length() { return picked.length }, item: (i: number) => picked[i], [Symbol.iterator]: () => picked[Symbol.iterator]() }
    Object.defineProperty(input, "files", { configurable: true, get: () => live })
    Object.defineProperty(input, "value", { configurable: true, get: () => "", set: () => { picked.length = 0 } })
    act(() => {
      fireEvent.change(screen.getByLabelText("Tags"), { target: { value: "x" } })
      fireEvent.change(input)
    })
    expect(await screen.findByText("choisi.zip")).toBeTruthy()
  })
})
