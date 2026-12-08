import { fileTypeFromBuffer } from "file-type";

import { validateSvg } from "@/lib/images/validate-upload";
import { ALLOWED_EXTENSIONS } from "./allowed-extensions";
import { sanitizeFilename } from "./sanitize-filename";
import { MAX_UPLOAD_BYTES, VIDEO_MAX_UPLOAD_BYTES } from "./upload-limits";

export { MAX_UPLOAD_BYTES, VIDEO_MAX_UPLOAD_BYTES, sanitizeFilename };

// Extensions texte que file-type ne peut pas détecter (pas de magic bytes)
const TEXT_EXTENSIONS = new Set(["txt", "csv", "json", "xml", "yaml", "yml", "md", "svg"]);

/** Type MIME imposé aux extensions texte : le type déclaré par le client n'est pas fiable. */
const TEXT_MIME_BY_EXT: Record<string, string> = {
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  md: "text/markdown",
  svg: "image/svg+xml",
};

/** Part maximale de caractères de contrôle (hors tabulation, retours) tolérée dans un texte. */
const MAX_CONTROL_RATIO = 0.02;

/** Signatures d'exécutables et d'archives refusées en tête d'un fichier texte. */
const BINARY_SIGNATURES: number[][] = [
  [0x4d, 0x5a], // MZ (exécutable Windows)
  [0x7f, 0x45, 0x4c, 0x46], // ELF
  [0x50, 0x4b, 0x03, 0x04], // PK (zip, docx, jar)
  [0x50, 0x4b, 0x05, 0x06],
  [0x1f, 0x8b], // gzip
  [0x25, 0x50, 0x44, 0x46], // PDF
  [0xca, 0xfe, 0xba, 0xbe], // Mach-O fat / classe Java
];

function startsWith(buffer: Buffer, sig: number[]): boolean {
  return buffer.length >= sig.length && sig.every((b, i) => buffer[i] === b);
}

/**
 * Contrôle de contenu d'un fichier texte (ASVS 5.0 L2, item 40) : seul un
 * binaire déguisé est refusé. L'encodage n'est pas imposé : UTF-8 (avec ou
 * sans BOM), UTF-16 avec BOM et Windows-1252 (CSV d'Excel) sont acceptés.
 * Refus : signature d'exécutable ou d'archive, octets nuls (hors UTF-16 avec
 * BOM), proportion excessive de caractères de contrôle.
 */
export function validateTextContent(buffer: Buffer): { ok: true } | { ok: false; error: string } {
  if (BINARY_SIGNATURES.some((sig) => startsWith(buffer, sig))) {
    return { ok: false, error: "Contenu texte invalide (fichier binaire)" };
  }
  let text: string;
  if (startsWith(buffer, [0xff, 0xfe])) {
    text = buffer.subarray(2).toString("utf16le");
  } else if (startsWith(buffer, [0xfe, 0xff])) {
    // Longueur impaire : `swap16` lèverait une exception (500 au lieu de 400).
    if ((buffer.length - 2) % 2 !== 0) {
      return { ok: false, error: "Contenu texte invalide (UTF-16 tronqué)" };
    }
    text = Buffer.from(buffer.subarray(2)).swap16().toString("utf16le");
  } else {
    if (buffer.includes(0)) {
      return { ok: false, error: "Contenu texte invalide (octets nuls)" };
    }
    // Les octets hauts (accents Windows-1252 ou UTF-8) ne sont pas des caractères de contrôle.
    text = buffer.toString("latin1");
  }
  if (text.length > 0) {
    let control = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if ((c < 0x20 && c !== 9 && c !== 10 && c !== 13 && c !== 12) || c === 0x7f) control++;
    }
    if (control / text.length > MAX_CONTROL_RATIO) {
      return { ok: false, error: "Contenu texte invalide (caractères de contrôle)" };
    }
  }
  return { ok: true };
}

/**
 * Type établi d'un fichier : pour une extension texte, dérivé de l'extension ;
 * sinon le type déclaré. À utiliser pour choisir limite et profil de validation.
 */
export function establishedTypeOf(file: { name: string; type: string }): string {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  return TEXT_MIME_BY_EXT[ext] ?? file.type;
}

/** Profil du banc de montage vidéo : règles historiques de /api/video/upload. */
export const VIDEO_ALLOWED_TYPES = new Set([
  "video/mp4", "video/quicktime", "video/webm", "video/x-msvideo", "video/x-matroska",
  "audio/mpeg", "audio/wav", "audio/aac", "audio/ogg",
  "audio/flac", "audio/x-flac", "audio/mp4", "audio/x-m4a", "audio/x-wav",
]);

export type ValidationProfile = "default" | "video";

export type UploadValidation =
  | { ok: true; ext: string; safeName: string; mime: string }
  | { ok: false; status: 400 | 413 | 415; error: string };

async function validateVideoUpload(
  file: { name: string; size: number; type: string },
  buffer: Buffer,
): Promise<UploadValidation> {
  if (!VIDEO_ALLOWED_TYPES.has(file.type)) {
    return { ok: false, status: 400, error: "Type de fichier non autorisé" };
  }
  if (file.size > VIDEO_MAX_UPLOAD_BYTES) {
    return { ok: false, status: 413, error: "Fichier trop volumineux (max 200 Mo)" };
  }
  // Magic bytes : le contenu réel doit être un média (anti-spoof d'extension).
  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !(detected.mime.startsWith("video/") || detected.mime.startsWith("audio/"))) {
    return { ok: false, status: 415, error: "Le contenu du fichier n'est pas un média reconnu" };
  }
  const nameExt = file.name.split(".").length > 1 ? file.name.split(".").pop()!.toLowerCase() : "";
  const ext = /^[a-z0-9]{1,8}$/.test(nameExt) ? nameExt : detected.ext;
  return { ok: true, ext, safeName: sanitizeFilename(file.name), mime: file.type };
}

export async function validateUpload(
  file: { name: string; size: number; type: string },
  buffer: Buffer,
  profile: ValidationProfile = "default",
): Promise<UploadValidation> {
  if (profile === "video") return validateVideoUpload(file, buffer);
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, status: 413, error: "Fichier trop volumineux (max 50 Mo)" };
  }

  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { ok: false, status: 400, error: `Extension .${ext} non autorisée` };
  }

  // H9 : le SVG est un document actif. Il saute le controle des octets magiques
  // (file-type ne le connait pas), donc son contenu est controle ici.
  if (ext === "svg") {
    const verdict = validateSvg(buffer);
    if (!verdict.ok) return { ok: false, status: 400, error: verdict.error };
  }

  if (TEXT_EXTENSIONS.has(ext) && ext !== "svg") {
    const verdict = validateTextContent(buffer);
    if (!verdict.ok) return { ok: false, status: 400, error: verdict.error };
  }

  let detectedMime: string | undefined = TEXT_MIME_BY_EXT[ext];
  // SEC-05 : magic bytes pour les fichiers binaires
  if (!TEXT_EXTENSIONS.has(ext)) {
    const detected = await fileTypeFromBuffer(buffer);
    if (!detected) {
      return { ok: false, status: 415, error: "Type de fichier non reconnu" };
    }
    const normalizedExt = ext === "jpg" ? "jpeg" : ext;
    const normalizedDetected = detected.ext === "jpg" ? "jpeg" : detected.ext;
    if (normalizedExt !== normalizedDetected) {
      return {
        ok: false,
        status: 400,
        error: `Type de fichier incohérent : extension .${ext} mais contenu détecté comme .${detected.ext}`,
      };
    }
    detectedMime = detected.mime;
  }

  return {
    ok: true,
    ext,
    safeName: sanitizeFilename(file.name),
    mime: TEXT_MIME_BY_EXT[ext] ?? (file.type || detectedMime || "application/octet-stream"),
  };
}
