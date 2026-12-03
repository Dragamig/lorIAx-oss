import JSZip from "jszip";

import { extensionOf, isAllowedExtension } from "../allowed-extensions";
import { maxUploadBytesFor } from "../upload-limits";
import { planFolders } from "./folder-plan";
import { ZIP_MAX_FILES, ZIP_MAX_SOURCE_BYTES, ZIP_MAX_UNZIPPED_BYTES } from "./limits";
import { mimeForName } from "./read-entry";

export type ZipPlanEntry = { path: string; name: string; dirPath: string[]; size: number };

export type ZipIgnored = {
  path: string;
  reason: "macosx" | "dsstore" | "hidden" | "unsafe_path" | "type_refused" | "empty" | "too_large_entry";
};

export type ZipInspection =
  | {
      ok: true;
      entries: ZipPlanEntry[];
      totalBytes: number;
      ignored: ZipIgnored[];
      folders: string[][];
      flattenedDepth: number;
      /** Dossier racine unique du zip, retiré du plan : nom proposé pour le dossier d'extraction. */
      rootName?: string;
    }
  | {
      ok: false;
      reason: "too_many_files" | "too_big" | "unreadable" | "empty" | "too_many_folders";
      files?: number;
      bytes?: number;
    };

// Table CP437 des octets 0x80 à 0xFF (anciens zips sans drapeau UTF-8).
const CP437_HIGH =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

function decodeCp437(bytes: ArrayLike<number>): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80];
  }
  return out;
}

/** Nom d'entrée sans drapeau UTF-8 : UTF-8 strict si valide, sinon CP437. Ne lève jamais. */
export function decodeZipName(input: Uint8Array | string[]): string {
  const bytes = input as ArrayLike<number>;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes as ArrayLike<number>));
  } catch {
    return decodeCp437(bytes);
  }
}

/** Règles de safe-zip.ts (serveur) reprises côté client : le chemin doit rester relatif et propre. */
function isSafePath(path: string): boolean {
  if (!path || path.startsWith("/") || path.includes("\\") || path.includes("\u0000")) return false;
  if (/^[a-zA-Z]:/.test(path)) return false;
  return !path.split("/").some((seg) => seg === ".." || seg === "." || seg === "");
}

function ignoreReason(path: string): ZipIgnored["reason"] | null {
  const segments = path.split("/");
  const name = segments[segments.length - 1];
  if (segments[0] === "__MACOSX") return "macosx";
  if (name === ".DS_Store" || name.toLowerCase() === "thumbs.db") return "dsstore";
  if (segments.some((s) => s.startsWith("."))) return "hidden";
  if (!isAllowedExtension(name) || !extensionOf(name)) return "type_refused";
  return null;
}

/**
 * Taille décompressée annoncée par l'annuaire central, SANS décompresser.
 * jszip n'expose aucune API publique pour cela : on lit `_data.uncompressedSize` (interne,
 * même accès que safe-zip.ts), isolé ici et couvert par un test pour qu'un changement de
 * structure se voie. Une entrée annoncée vide est chargée comme contenu "" (chaîne ou
 * Promise résolue). La valeur peut mentir : readZipEntry compte les octets réellement produits.
 */
export function announcedSize(obj: JSZip.JSZipObject): number | null {
  const data = (obj as unknown as { _data?: unknown })._data;
  if (data === "" || data instanceof Promise) return 0;
  if (typeof data !== "object" || data === null) return null;
  const size = (data as { uncompressedSize?: unknown }).uncompressedSize;
  return typeof size === "number" && Number.isFinite(size) && size >= 0 ? size : null;
}

/** Ouvre le zip (annuaire central seul, rien n'est décompressé). Refuse au-delà de ZIP_MAX_SOURCE_BYTES. */
export async function loadZipArchive(file: File): Promise<JSZip> {
  if (file.size > ZIP_MAX_SOURCE_BYTES) throw new Error("zip source too big");
  return JSZip.loadAsync(await file.arrayBuffer(), { checkCRC32: false, decodeFileName: decodeZipName });
}

/**
 * Lit l'annuaire central d'un zip SANS rien décompresser et produit le plan d'extraction.
 * Les tailles sont celles annoncées : la lecture réelle est bornée par readZipEntry.
 */
export async function inspectZip(file: File): Promise<ZipInspection> {
  if (file.size > ZIP_MAX_SOURCE_BYTES) return { ok: false, reason: "too_big", bytes: file.size };

  let zip: JSZip;
  try {
    zip = await loadZipArchive(file);
  } catch {
    return { ok: false, reason: "unreadable" };
  }

  const directorySize = Object.keys(zip.files).length;
  if (directorySize > ZIP_MAX_FILES * 10) return { ok: false, reason: "too_many_files", files: directorySize };

  const entries: ZipPlanEntry[] = [];
  const ignored: ZipIgnored[] = [];
  let totalBytes = 0;

  for (const key of Object.keys(zip.files)) {
    const obj = zip.files[key];
    if (obj.dir) continue;
    const original = (obj as unknown as { unsafeOriginalName?: string }).unsafeOriginalName;
    const path = original ?? key;

    if ((original !== undefined && original !== key) || !isSafePath(path)) {
      ignored.push({ path, reason: "unsafe_path" });
      continue;
    }
    const reason = ignoreReason(path);
    if (reason) {
      ignored.push({ path, reason });
      continue;
    }
    const size = announcedSize(obj);
    if (size === null) return { ok: false, reason: "unreadable" };
    if (size === 0) {
      ignored.push({ path, reason: "empty" });
      continue;
    }
    const segments = path.split("/");
    const name = segments.pop() as string;
    if (size > maxUploadBytesFor({ type: mimeForName(name) })) {
      ignored.push({ path, reason: "too_large_entry" });
      continue;
    }
    entries.push({ path, name, dirPath: segments, size });
    totalBytes += size;
  }

  if (entries.length > ZIP_MAX_FILES) return { ok: false, reason: "too_many_files", files: entries.length };
  if (totalBytes > ZIP_MAX_UNZIPPED_BYTES) return { ok: false, reason: "too_big", bytes: totalBytes };
  if (entries.length === 0) return { ok: false, reason: "empty" };

  const plan = planFolders(entries);
  if (!plan.ok) return { ok: false, reason: "too_many_folders", files: entries.length };

  return {
    ok: true,
    entries: plan.entries,
    totalBytes,
    ignored,
    folders: plan.folders,
    flattenedDepth: plan.flattenedDepth,
    ...(plan.rootName ? { rootName: plan.rootName } : {}),
  };
}
