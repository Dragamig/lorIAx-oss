"use client"

import { useId } from "react"
import { AlertTriangle, Archive, ChevronRight, FileText, Folder, Hash, Loader2, X } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/ui/hint"
import { FOLDER_NAME_MAX } from "@/lib/media/folder-limits"
import { ZIP_MAX_FILES, ZIP_MAX_UNZIPPED_BYTES } from "@/lib/media/zip-extract/limits"
import type { ZipIgnored } from "@/lib/media/zip-extract/inspect-zip"
import { HelpTip } from "./help-tip"
import { formatMediaSize } from "./media-format"
import { folderNameProblem, zipRefusal, type ZipChoice, type ZipMode, type ZipQuota } from "./use-zip-choices"

type Props = {
  file: File
  choice: ZipChoice
  quota?: ZipQuota | null
  onRemove: () => void
  onMode: (mode: ZipMode) => void
  onFolderName: (name: string) => void
  onToggleIgnored: () => void
}

const SYSTEM_REASONS = new Set<ZipIgnored["reason"]>(["macosx", "dsstore"])
const MAX_LISTED = 20

export function UploadZipRow({ file, choice, quota, onRemove, onMode, onFolderName, onToggleIgnored }: Props) {
  const t = useTranslations("library.upload")
  const tz = useTranslations("library.upload.zip")
  const locale = useLocale()
  const ids = useId()
  const size = (n: number) => formatMediaSize(n, locale)
  const refusal = zipRefusal(choice, quota)
  const ready = choice.state === "ready" ? choice : null
  const extracting = ready?.mode === "extract" && !refusal
  const refusalText = refusal
    ? tz(`refused.${refusal.kind}`, {
        files: String(refusal.kind === "quota" ? 0 : (refusal.files ?? 0)),
        size: size(refusal.bytes ?? 0),
        maxFiles: String(ZIP_MAX_FILES),
        maxSize: size(ZIP_MAX_UNZIPPED_BYTES),
      })
    : null
  const nameProblem = ready && extracting ? folderNameProblem(ready.folderName) : null

  const ignored = ready?.plan.ignored ?? []
  const groups = new Map<ZipIgnored["reason"], number>()
  for (const i of ignored) groups.set(i.reason, (groups.get(i.reason) ?? 0) + 1)
  const listed = ignored.filter((i) => !SYSTEM_REASONS.has(i.reason))
  const count = ready?.plan.entries.length ?? 0

  const radio = (mode: ZipMode, Icon: typeof Folder) => {
    const off = mode === "extract" && (choice.state !== "ready" || Boolean(refusal))
    const checked = mode === "extract" ? Boolean(extracting) : !extracting
    return (
      <Hint label={off && refusalText ? refusalText : tz(`${mode}Tip`)} disabled={off} className="tipl">
        <label
          data-off={off || undefined}
          className={`relative inline-flex min-h-7 items-center gap-1.5 px-2.5 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring ${
            checked ? "bg-primary text-primary-foreground" : "bg-card"
          } ${off ? "cursor-not-allowed opacity-45" : "cursor-pointer"}`}
        >
          <input
            type="radio"
            name={`${ids}-mode`}
            value={mode}
            checked={checked}
            disabled={off}
            aria-label={tz(`${mode}Aria`)}
            onChange={() => onMode(mode)}
            className="absolute inset-0 m-0 opacity-0"
          />
          <Icon className="h-4 w-4" aria-hidden />
          {tz(mode)}
        </label>
      </Hint>
    )
  }

  return (
    <div className="bg-muted rounded-lg px-2.5 py-2" data-testid="zip-row">
      <div className="flex items-center gap-2">
        <Archive className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-semibold" title={file.name}>
          {file.name}
        </span>
        <span className="text-muted-foreground text-xs">{size(file.size)}</span>
        <Hint label={t("removeStaged", { name: file.name })} align="end">
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t("removeStaged", { name: file.name })} onClick={onRemove}>
            <X aria-hidden />
          </Button>
        </Hint>
      </div>

      {choice.state === "loading" ? (
        <p role="status" className="text-muted-foreground mt-2 ml-6 flex items-center gap-2 text-xs">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {tz("analyzing")}
        </p>
      ) : (
        <>
          <div className="mt-1 ml-6 flex flex-wrap items-center gap-2">
            <span id={`${ids}-label`} className="text-muted-foreground text-xs">
              {tz("label")}
            </span>
            <HelpTip label={tz("helpLabel")} text={tz("help")} />
            <div role="radiogroup" aria-labelledby={`${ids}-label`} className="border-input bg-card inline-flex overflow-hidden rounded-lg border [&>span+span]:border-input [&>span+span]:border-l">
              {radio("extract", Folder)}
              {radio("keep", Archive)}
            </div>
          </div>

          {refusalText && (
            <div role="alert" className="bg-destructive/15 text-destructive mt-2 ml-6 flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <div>
                <b className="font-semibold">{tz("refusedTitle")}</b> : {refusalText}
              </div>
            </div>
          )}

          {ready && extracting && (
            <>
              <div className="mt-2 ml-6 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                  <FileText className="h-4 w-4" aria-hidden />
                  {count === 1 ? tz("filesOne") : tz("filesMany", { count: String(count) })}
                </span>
                <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                  <Hash className="h-4 w-4" aria-hidden />
                  {tz("unzippedSize", { size: size(ready.plan.totalBytes) })}
                </span>
                <label className="flex min-w-44 flex-1 items-center gap-1.5">
                  <Folder className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden />
                  <input
                    type="text"
                    value={ready.folderName}
                    aria-label={tz("folderName")}
                    aria-invalid={nameProblem ? true : undefined}
                    onChange={(e) => onFolderName(e.target.value)}
                    className="border-input bg-background text-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-7 w-full rounded-lg border px-2.5 text-sm outline-none focus-visible:ring-3 aria-[invalid=true]:border-destructive"
                  />
                </label>
              </div>
              {nameProblem && (
                <p role="alert" className="text-destructive mt-1 ml-6 text-xs">
                  {tz(nameProblem === "required" ? "folderRequired" : "folderTooLong", { max: String(FOLDER_NAME_MAX) })}
                </p>
              )}
              {ready.plan.flattenedDepth > 0 && (
                <p role="status" className="bg-amber-500/15 text-amber-800 dark:text-amber-300 mt-2 ml-6 rounded-lg px-2.5 py-2 text-xs">
                  {tz("flattened", { max: String(8) })}
                </p>
              )}
              {ignored.length > 0 && (
                <div role="status" className="bg-amber-500/15 text-amber-800 dark:text-amber-300 mt-2 ml-6 flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <div className="min-w-0">
                    <b className="font-semibold">{ignored.length === 1 ? tz("ignoredOne") : tz("ignoredMany", { count: String(ignored.length) })}</b>
                    {" : "}
                    {[...groups].map(([r, n]) => `${n} ${tz(`reasons.${r}`)}`).join(", ")}
                    {". "}
                    <Hint label={tz("detailTip")}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        aria-expanded={ready.showIgnored}
                        aria-label={tz("detailAria")}
                        onClick={onToggleIgnored}
                        className="min-h-6 gap-0.5 px-0.5 text-xs underline"
                      >
                        <ChevronRight className={`h-3 w-3 transition-transform ${ready.showIgnored ? "rotate-90" : ""}`} aria-hidden />
                        {ready.showIgnored ? tz("hideDetail") : tz("showDetail")}
                      </Button>
                    </Hint>
                    {ready.showIgnored && (
                      <ul className="mt-1 grid gap-0.5" aria-label={tz("detailAria")}>
                        {listed.slice(0, MAX_LISTED).map((i) => (
                          <li key={i.path} className="flex gap-1.5">
                            <X className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                            <span className="min-w-0 break-all">
                              {i.path} <span className="opacity-80">({tz(`reasons.${i.reason}`)})</span>
                            </span>
                          </li>
                        ))}
                        {listed.length > MAX_LISTED && <li>{tz("detailMore", { count: String(listed.length - MAX_LISTED) })}</li>}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
