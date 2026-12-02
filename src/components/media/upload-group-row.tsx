"use client"

import { useState } from "react"
import { AlertTriangle, Archive, CheckCircle2, ChevronRight, Copy, FileIcon, Loader2, Upload } from "lucide-react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/ui/hint"
import { ActionButton } from "./action-button"
import { extensionOf, type UploadItem, type UploadQueue } from "./upload-queue"

/** Au-delà, la liste des enfants est repliée par défaut. */
export const GROUP_COLLAPSE_AFTER = 50

export function UploadGroupRow({ item, children, queue }: { item: UploadItem; children: UploadItem[]; queue: UploadQueue }) {
  const t = useTranslations("library.upload")
  const tg = useTranslations("library.upload.zip.group")
  const group = item.group
  const [openOverride, setOpenOverride] = useState<boolean | null>(null)
  if (!group) return null
  const open = openOverride ?? children.length <= GROUP_COLLAPSE_AFTER
  const busy = group.phase === "folders" || group.phase === "extracting"
  const partial = group.phase === "partial"
  const failedKids = children.filter((c) => c.status === "error")
  const retryable = failedKids.filter((c) => ["network", "interrupted", "server"].includes(c.error?.kind ?? "")).length
  const pct = Math.round(item.progress * 100)
  const doneCount = group.done
  const folder = group.folderName

  const title =
    group.phase === "cancelled"
      ? tg("titleCancelled", { name: item.name })
      : busy
        ? tg("title", { name: item.name })
        : group.phase === "done"
          ? tg("titleDone", { name: item.name })
          : tg("titleFailed", { name: item.name })
  let detail: string
  if (busy) detail = group.phase === "folders" ? tg("creatingFolders") : tg("progress", { done: String(doneCount), total: String(group.total), pct: String(pct) })
  else if (group.phase === "done") detail = tg("doneIn", { count: String(group.total), folder })
  else if (group.phase === "cancelled") detail = tg("cancelledDetail", { done: String(doneCount) })
  else if (partial) detail = tg("partial", { done: String(doneCount), failed: String(group.failed) })
  else detail = item.error ? t(`errors.${item.error.kind}`, { ext: "", limit: "50" }) : tg("failedDetail")
  const isError = group.phase === "error" || partial
  const kidError = (c: UploadItem) =>
    c.error
      ? c.error.kind === "format"
        ? t("errors.format", { ext: c.error.ext || extensionOf(c.name) || "?" })
        : c.error.kind === "too_large"
          ? t("errors.too_large", { limit: String(c.error.limitMb ?? 50) })
          : t(`errors.${c.error.kind}`)
      : t(`status.${c.status}`)

  return (
    <li className="space-y-1 border-b border-border py-2 text-sm last:border-0" data-status={item.status} data-group={item.id}>
      <div className="flex items-center gap-2">
        {group.phase === "done" ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        ) : isError ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden />
        ) : busy ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
        ) : (
          <Archive className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <Hint label={open ? tg("collapse") : tg("expand")}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={open ? tg("collapse") : tg("expand")}
            aria-expanded={open}
            onClick={() => setOpenOverride(!open)}
          >
            <ChevronRight className={`h-4 w-4 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
          </Button>
        </Hint>
        <span className="min-w-0 flex-1 truncate font-medium" title={title}>
          {title}
        </span>
        {busy && (
          <ActionButton
            id="cancelUpload"
            tipAlign="end"
            label={tg("cancel", { name: item.name })}
            onAction={() => {
              queue.cancelGroup(item.id)
              toast(tg("toastCancelled", { name: item.name }))
            }}
          />
        )}
        {partial && (
          <ActionButton
            id="retryUpload"
            tipAlign="end"
            showLabel
            size="sm"
            variant="outline"
            label={tg("retry")}
            disabledReason={retryable === 0 ? tg("retryNone") : undefined}
            onAction={() => queue.retryGroup(item.id)}
          />
        )}
        {group.phase === "error" && (
          <ActionButton id="retryUpload" tipAlign="end" label={tg("retryAll")} onAction={() => queue.retryGroup(item.id)} />
        )}
        {!busy && (
          <ActionButton
            id="removeUpload"
            tipAlign="end"
            onAction={() => {
              if (queue.remove(item.id)) toast(t("toastRemoved", { name: item.name }))
            }}
          />
        )}
      </div>
      {(busy || partial) && (
        <div
          role="progressbar"
          aria-label={tg("progressLabel", { name: item.name })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div className={`h-full rounded-full ${partial ? "bg-destructive" : "bg-primary"}`} style={{ width: `${item.progress * 100}%` }} />
        </div>
      )}
      {isError ? (
        <p role="alert" className="pl-6 text-xs text-destructive">
          {detail}
        </p>
      ) : (
        <p className="pl-6 text-xs text-muted-foreground" aria-live={busy ? "off" : undefined}>
          {detail}
        </p>
      )}
      {open && children.length > 0 && (
        <ul className="ml-6 max-h-40 overflow-y-auto rounded-md border border-border" tabIndex={0} aria-label={tg("childrenLabel")}>
          {children.map((c) => (
            <li key={c.id} className="flex items-center gap-2 px-2 py-1 text-xs" data-status={c.status}>
              {c.status === "done" ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
              ) : c.status === "error" ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden />
              ) : c.status === "uploading" || c.status === "hashing" ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />
              ) : (
                <FileIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <span className="min-w-0 flex-1 truncate" title={c.name}>
                {c.name}
              </span>
              {c.status === "duplicate" && (
                <>
                  <Button type="button" size="xs" onClick={() => queue.resolveDuplicate(c.id, "reuse")}>
                    <Copy aria-hidden />
                    {t("reuse")}
                  </Button>
                  <Button type="button" size="xs" variant="outline" onClick={() => queue.resolveDuplicate(c.id, "upload")}>
                    <Upload aria-hidden />
                    {t("uploadAnyway")}
                  </Button>
                </>
              )}
              <span className={`shrink-0 ${c.status === "error" ? "text-destructive" : "text-muted-foreground"}`}>
                {c.status === "error" ? kidError(c) : t(`status.${c.status === "done" && c.reused ? "reused" : c.status}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
