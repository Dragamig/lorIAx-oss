"use client"

import { toast } from "sonner"
import { useTranslations } from "next-intl"
import { ActionButton } from "./action-button"
import type { UploadItem, UploadQueue } from "./upload-queue"

const FINISHED = new Set(["done", "error", "cancelled"])

/** « Vider les terminés » : retire de la file les envois terminés, en erreur ou annulés. */
export function ClearFinishedButton({ queue, items }: { queue: UploadQueue; items: UploadItem[] }) {
  const t = useTranslations("library.upload")
  // Un groupe zip compte pour un seul envoi : ses enfants ne sont pas comptés à part.
  const finished = items.filter((i) => !i.groupId && FINISHED.has(i.status)).length
  return (
    <ActionButton
      id="clearFinishedUploads"
      tipAlign="end"
      showLabel
      size="sm"
      variant="outline"
      disabledReason={finished === 0 ? t("clearFinishedNone") : undefined}
      onAction={() => {
        queue.clearFinished()
        toast(t("toastCleared", { count: finished }))
      }}
    />
  )
}
