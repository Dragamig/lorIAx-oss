import type JSZip from "jszip";

import { extensionOf } from "../allowed-extensions";
import { maxUploadBytesFor } from "../upload-limits";
import type { ZipPlanEntry } from "./inspect-zip";
import { ZIP_MAX_UNZIPPED_BYTES } from "./limits";

/** Archive hostile : une entrée ou le cumul dépasse ce qui a été annoncé ou autorisé. */
export class ZipLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipLimitError";
  }
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  md: "text/markdown",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  zip: "application/zip",
  tar: "application/x-tar",
  gz: "application/gzip",
};

/** Type MIME déduit de l'extension (le serveur revérifie le contenu). */
export function mimeForName(name: string): string {
  return MIME_BY_EXT[extensionOf(name)] ?? "application/octet-stream";
}

/** `internalStream` existe dans jszip mais pas dans ses types publics. */
type ZipObjectWithStream = {
  internalStream(type: "uint8array"): {
    on(event: "data", fn: (chunk: Uint8Array) => void): ZipStream;
    on(event: "error", fn: (e: Error) => void): ZipStream;
    on(event: "end", fn: () => void): ZipStream;
    pause(): void;
    resume(): void;
  };
};
type ZipStream = ReturnType<ZipObjectWithStream["internalStream"]>;

function abortError(): Error {
  const e = new Error("aborted");
  e.name = "AbortError";
  return e;
}

/**
 * Décompresse UNE entrée à la demande, en flux, avec un compteur d'octets réellement
 * produits (la taille annoncée peut mentir). `budget.total` cumule les octets lus de
 * toutes les entrées du zip. Rejette ZipLimitError au dépassement, AbortError sur signal.
 */
export async function readZipEntry(
  zip: JSZip,
  entry: ZipPlanEntry,
  signal: AbortSignal,
  budget: { total: number },
): Promise<File> {
  if (signal.aborted) throw abortError();
  const obj = zip.file(entry.path);
  if (!obj) throw new Error(`Entrée absente de l'archive : ${entry.path}`);

  const type = mimeForName(entry.name);
  const limit = Math.min(entry.size, maxUploadBytesFor({ type }));

  const chunks: Uint8Array[] = [];
  await new Promise<void>((resolve, reject) => {
    let produced = 0;
    let settled = false;
    const stream = (obj as unknown as ZipObjectWithStream).internalStream("uint8array");
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (err) {
        stream.pause();
        reject(err);
      } else resolve();
    };
    const onAbort = () => finish(abortError());
    signal.addEventListener("abort", onAbort);

    stream
      .on("data", (chunk: Uint8Array) => {
        if (settled) return;
        produced += chunk.length;
        budget.total += chunk.length;
        if (produced > limit) return finish(new ZipLimitError("entry exceeds announced size"));
        if (budget.total > ZIP_MAX_UNZIPPED_BYTES) return finish(new ZipLimitError("zip exceeds total size"));
        chunks.push(chunk);
      })
      .on("error", (e: Error) => finish(e))
      .on("end", () => finish())
      .resume();
  });

  return new File(chunks as unknown as BlobPart[], entry.name, { type });
}
