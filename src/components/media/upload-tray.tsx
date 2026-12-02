"use client"

import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { ClearFinishedButton } from "./clear-finished-button"
import { UploadGroupRow } from "./upload-group-row"
import { UploadItemRow } from "./upload-item-row"
import { toRows } from "./upload-groups"
import type { UploadQueue } from "./upload-queue"
import { useBatchToast, useQueueSnapshot } from "./use-upload-queue"

type Props = {
  queue: UploadQueue
  /** Masqué quand le dialogue est ouvert (il affiche déjà la file). */
  hidden?: boolean
  onOpen: () => void
  onMutated?: () => void
  /** « Ouvrir le dossier » du toast de fin d'une extraction de zip. */
  onOpenFolder?: (folderId: string) => void
}

/** Suivi flottant réduit : actif, en erreur ou en attente de choix de doublon. */
export function UploadTray({ queue, hidden, onOpen, onMutated, onOpenFolder }: Props) {
  const t = useTranslations("library.upload")
  const items = useQueueSnapshot(queue)
  useBatchToast(queue, onMutated, undefined, onOpenFolder)

  // Un groupe zip est un seul envoi : ses enfants ne sont jamais comptés ni listés à part.
  const rows = toRows(items)
  const visible = rows.filter((r) => r.item.status !== "done" && r.item.status !== "cancelled")
  const doneCount = rows.filter((r) => r.item.status === "done").length

  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-40 w-80 max-w-[calc(100vw-2rem)]">
      {!hidden && visible.length > 0 && (
        <div className="pointer-events-auto rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-sm font-medium">
              {t("trayTitle", { done: String(doneCount), total: String(rows.length) })}
            </span>
            <div className="flex items-center gap-1">
              <ClearFinishedButton queue={queue} items={items} />
              <Button size="sm" variant="outline" onClick={onOpen}>
                {t("trayOpen")}
              </Button>
            </div>
          </div>
          <ul className="max-h-48 overflow-y-auto">
            {visible.slice(0, 5).map((r) =>
              r.item.kind === "zip_group" ? (
                <UploadGroupRow key={r.item.id} item={r.item} queue={queue}>
                  {r.children}
                </UploadGroupRow>
              ) : (
                <UploadItemRow key={r.item.id} item={r.item} queue={queue} />
              ),
            )}
          </ul>
        </div>
      )}
    </div>
  )
}
