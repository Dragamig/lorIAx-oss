"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FOLDER_NAME_MAX } from "@/lib/media/folder-limits";
import type { LibraryStats } from "@/lib/media/list";
import { sanitizeFilename } from "@/lib/media/sanitize-filename";
import {
  inspectZip,
  type ZipInspection,
} from "@/lib/media/zip-extract/inspect-zip";
import type { ZipPlan } from "./upload-queue";

export type ZipMode = "extract" | "keep";
export type ZipRefused = Extract<ZipInspection, { ok: false }>;
export type ZipChoice =
  | { state: "loading" }
  | {
      state: "ready";
      plan: ZipPlan;
      mode: ZipMode;
      folderName: string;
      showIgnored: boolean;
    }
  | { state: "refused"; inspection: ZipRefused };

export type ZipQuota = Partial<Pick<LibraryStats, "usedBytes" | "limitBytes">>;
/** Raison pour laquelle l'extraction est impossible, ou null. */
export type ZipRefusal =
  | {
      kind:
        | "too_many_files"
        | "too_big"
        | "too_many_folders"
        | "empty"
        | "unreadable";
      files?: number;
      bytes?: number;
    }
  | { kind: "quota"; bytes: number };

const ZIP_TYPES = new Set([
  "",
  "application/zip",
  "application/x-zip-compressed",
]);

export function isZipFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(".zip") && ZIP_TYPES.has(file.type);
}

export function defaultFolderName(file: File): string {
  return sanitizeFilename(file.name.replace(/\.zip$/i, "")).slice(
    0,
    FOLDER_NAME_MAX,
  );
}

export function zipRefusal(
  choice: ZipChoice,
  quota?: ZipQuota | null,
): ZipRefusal | null {
  if (choice.state === "refused") {
    const { reason, files, bytes } = choice.inspection;
    return { kind: reason, files, bytes };
  }
  if (
    choice.state === "ready" &&
    quota?.limitBytes != null &&
    (quota.usedBytes ?? 0) + choice.plan.totalBytes > quota.limitBytes
  ) {
    return { kind: "quota", bytes: choice.plan.totalBytes };
  }
  return null;
}

/** Mode réellement appliqué : l'extraction n'est possible que pour un zip analysé sans refus. */
export function isExtracting(
  choice: ZipChoice | undefined,
  quota?: ZipQuota | null,
): choice is Extract<ZipChoice, { state: "ready" }> {
  return (
    choice?.state === "ready" &&
    choice.mode === "extract" &&
    !zipRefusal(choice, quota)
  );
}

export function folderNameProblem(
  name: string,
): "required" | "too_long" | null {
  const n = name.trim();
  return n.length === 0
    ? "required"
    : n.length > FOLDER_NAME_MAX
      ? "too_long"
      : null;
}

/** Inspecte chaque zip ajouté à la sélection (annulable si retiré) et garde son choix. */
export function useZipChoices(staged: File[]) {
  const [choices, setChoices] = useState<Map<File, ZipChoice>>(new Map());
  const live = useRef(new Map<File, { aborted: boolean }>());
  /** Les inspections s'enchaînent : un seul annuaire de zip en mémoire à la fois. */
  const tail = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    const present = new Set(staged);
    for (const file of staged) {
      if (!isZipFile(file) || live.current.has(file)) continue;
      const ctl = { aborted: false };
      live.current.set(file, ctl);
      setChoices((m) => new Map(m).set(file, { state: "loading" }));
      const settle = (c: ZipChoice) => {
        if (!ctl.aborted) setChoices((m) => new Map(m).set(file, c));
      };
      const turn = tail.current.then(() =>
        ctl.aborted ? null : inspectZip(file),
      );
      tail.current = turn.catch(() => null);
      turn.then(
        (r) =>
          !r
            ? undefined
            : settle(
                r.ok
                  ? {
                      state: "ready",
                      plan: r,
                      mode: "extract",
                      folderName: r.rootName ?? defaultFolderName(file),
                      showIgnored: false,
                    }
                  : { state: "refused", inspection: r },
              ),
        () =>
          settle({
            state: "refused",
            inspection: { ok: false, reason: "unreadable" },
          }),
      );
    }
    for (const [file, ctl] of [...live.current]) {
      if (present.has(file)) continue;
      ctl.aborted = true;
      live.current.delete(file);
      setChoices((m) => {
        const next = new Map(m);
        next.delete(file);
        return next;
      });
    }
  }, [staged]);

  const patch = useCallback(
    (
      file: File,
      p: Partial<{ mode: ZipMode; folderName: string; showIgnored: boolean }>,
    ) => {
      setChoices((m) => {
        const cur = m.get(file);
        return cur?.state === "ready"
          ? new Map(m).set(file, { ...cur, ...p })
          : m;
      });
    },
    [],
  );

  return { choices, patch };
}
