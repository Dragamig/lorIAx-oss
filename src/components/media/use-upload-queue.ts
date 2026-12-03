"use client"

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { createUploadQueue, type UploadItem, type UploadQueue, type UploadQueueOptions } from "./upload-queue"

export function useUploadQueue(opts?: UploadQueueOptions): UploadQueue {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => createUploadQueue(opts), [])
}

const EMPTY: UploadItem[] = []

export function useQueueSnapshot(queue: UploadQueue): UploadItem[] {
  return useSyncExternalStore(queue.subscribe, queue.snapshot, () => EMPTY)
}

const BUSY = new Set(["queued", "hashing", "uploading"])

/**
 * Un seul toast de fin de lot (« 4 fichiers ajoutés »), « Annuler » met les médias
 * téléversés du lot à la corbeille. Appelle onMutated pour rafraîchir la liste.
 */
export function useBatchToast(queue: UploadQueue, onMutated?: () => void, onUndone?: (ids: string[]) => void, onOpenFolder?: (folderId: string) => void) {
  const t = useTranslations("library")
  // Refs : le rappel change à chaque rendu et ne doit ni réabonner ni vider l'historique des lots déjà annoncés.
  const onMutatedRef = useRef(onMutated)
  const onUndoneRef = useRef(onUndone)
  const onOpenFolderRef = useRef(onOpenFolder)
  const reportedRef = useRef(new Set<string>())
  useEffect(() => {
    onMutatedRef.current = onMutated
    onUndoneRef.current = onUndone
    onOpenFolderRef.current = onOpenFolder
  })
  useEffect(() => {
    const reported = reportedRef.current
    const trash = (ids: string[]) => {
      void fetch("/api/media/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "trash", ids }),
      })
        .then((r) => {
          if (r.ok) {
            toast.success(t("upload.undone"))
            onUndoneRef.current?.(ids)
          } else toast.error(t("upload.undoFailed"))
          onMutatedRef.current?.()
        })
        .catch(() => toast.error(t("upload.undoFailed")))
    }
    const unsubscribe = queue.subscribe(() => {
      const all = queue.snapshot()
      // Un groupe zip a son propre toast : ni le parent ni ses enfants ne passent par le lot de fichiers ordinaires.
      for (const p of all) {
        if (p.kind !== "zip_group" || !p.group) continue
        const g = p.group
        const kids = all.filter((k) => k.groupId === p.id)
        if (g.phase === "extracting" || g.phase === "folders") {
          if (!reported.has(`start:${p.id}`)) {
            reported.add(`start:${p.id}`)
            toast(t("upload.zip.group.toastStarted", { name: p.name }))
          }
          reported.delete(`end:${p.id}`)
          continue
        }
        if (reported.has(`end:${p.id}`) || g.phase === "cancelled") continue
        reported.add(`end:${p.id}`)
        reported.delete(`start:${p.id}`)
        if (g.phase === "done" || g.phase === "partial") onMutatedRef.current?.()
        const openAction = g.folderId
          ? { label: t("upload.zip.group.openFolder"), onClick: () => onOpenFolderRef.current?.(g.folderId as string) }
          : undefined
        if (g.phase === "done") {
          const uploaded = kids.filter((k) => k.status === "done" && k.mediaId && !k.reused).map((k) => k.mediaId as string)
          toast.success(t("upload.zip.group.toastDone", { count: String(g.done), folder: g.folderName }), {
            action: openAction,
            cancel: uploaded.length > 0 ? { label: t("actions.undo"), onClick: () => trash(uploaded) } : undefined,
          })
        } else if (g.phase === "partial") {
          toast.error(t("upload.zip.group.partial", { done: String(g.done), failed: String(g.failed) }), { action: openAction })
        } else {
          toast.error(p.error ? t(`upload.errors.${p.error.kind}`, { ext: "" }) : t("upload.zip.group.failedDetail"))
        }
      }
      const items = all.filter((i) => !i.groupId && i.kind !== "zip_group")
      // Envoi par parts interrompu ou refusé : un toast d'erreur, une seule fois.
      for (const i of items) {
        if (i.large && i.status === "error" && i.error && !reported.has(`err:${i.id}`)) {
          reported.add(`err:${i.id}`)
          toast.error(
            i.error.kind === "interrupted"
              ? t("upload.large.toastInterrupted", { name: i.name })
              : i.error.kind === "too_large"
                ? t("upload.errors.too_large", { limit: String(i.error.limitMb ?? 200) })
                : t(`upload.errors.${i.error.kind}`, { ext: i.error.ext ?? "" }),
          )
        } else if (i.status !== "error") reported.delete(`err:${i.id}`)
      }
      const busy = items.some((i) => BUSY.has(i.status))
      if (!busy) {
        const added = items.filter((i) => i.status === "done" && i.mediaId && !reported.has(i.id))
        added.forEach((i) => reported.add(i.id))
        if (added.length > 0) {
          onMutatedRef.current?.()
          const uploaded = added.filter((i) => !i.reused).map((i) => i.mediaId as string)
          const message = added.length === 1 ? t("upload.doneOne") : t("upload.doneMany", { count: String(added.length) })
          toast.success(message, {
            action:
              uploaded.length > 0
                ? {
                    label: t("actions.undo"),
                    onClick: () => trash(uploaded),
                  }
                : undefined,
          })
        }
      }
    })
    return unsubscribe
  }, [queue, t])
}
