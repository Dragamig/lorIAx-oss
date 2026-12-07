import net from "node:net";
import { auditLog } from "@/lib/audit/log";
import logger from "@/lib/logger";

/**
 * Analyse antivirus optionnelle via clamd (protocole INSTREAM sur TCP,
 * ASVS V5.4.3). Active seulement si `CLAMD_HOST` est défini ; sans lui, aucun
 * effet. Si clamd est configuré mais injoignable ou en erreur : refus
 * (fail-closed) avec un message générique.
 */

export interface ScanContext {
  userId: string | null;
  fileName: string;
  /** Route ou module d'origine, pour le journal. */
  source: string;
}

export type ScanVerdict =
  | { ok: true }
  | { ok: false; status: 413 | 422 | 503; error: string };

const CHUNK_BYTES = 64 * 1024;
const DEFAULT_PORT = 3310;
const DEFAULT_TIMEOUT_MS = 30_000;

/** Plafond métier par défaut : celui des vidéos (VIDEO_MAX_UPLOAD_BYTES). */
const DEFAULT_MAX_BYTES = 200 * 1024 * 1024;

/**
 * Taille maximale analysable. Doit rester inférieure ou égale au
 * `StreamMaxLength` de clamd (défaut clamd : 25 Mo, à relever à 200M).
 * Au-delà : refus explicite (fail-closed), jamais d'envoi sans analyse.
 */
export function clamdMaxBytes(): number {
  return Number(process.env.CLAMD_MAX_BYTES) || DEFAULT_MAX_BYTES;
}

export function clamdEnabled(): boolean {
  return Boolean(process.env.CLAMD_HOST?.trim());
}

export const TOO_LARGE_FOR_SCAN_MESSAGE =
  "Fichier trop volumineux pour l'analyse antivirus, fichier refusé";

class ClamdError extends Error {}

function instream(buffer: Buffer, host: string, port: number, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const chunks: Buffer[] = [];
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      fn();
    };
    sock.setTimeout(timeoutMs, () => done(() => reject(new ClamdError("timeout"))));
    sock.on("error", (err) => done(() => reject(err)));
    sock.on("data", (d: Buffer) => chunks.push(d));
    sock.on("end", () => done(() => resolve(Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim())));
    sock.on("connect", () => {
      sock.write("zINSTREAM\0");
      for (let off = 0; off < buffer.length; off += CHUNK_BYTES) {
        const part = buffer.subarray(off, off + CHUNK_BYTES);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.length);
        sock.write(len);
        sock.write(part);
      }
      sock.write(Buffer.alloc(4));
    });
  });
}

export async function scanUpload(buffer: Buffer, ctx: ScanContext): Promise<ScanVerdict> {
  const host = process.env.CLAMD_HOST?.trim();
  if (!host) return { ok: true };

  const port = Number(process.env.CLAMD_PORT) || DEFAULT_PORT;
  const timeoutMs = Number(process.env.CLAMD_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
  const unavailable: ScanVerdict = {
    ok: false,
    status: 503,
    error: "Analyse antivirus indisponible, fichier refusé",
  };

  const maxBytes = clamdMaxBytes();
  if (buffer.length > maxBytes) {
    logger.warn(
      { source: ctx.source, size: buffer.length, maxBytes },
      "[clamav] fichier au-delà de CLAMD_MAX_BYTES, téléversement refusé",
    );
    return { ok: false, status: 413, error: TOO_LARGE_FOR_SCAN_MESSAGE };
  }

  let reply: string;
  try {
    reply = await instream(buffer, host, port, timeoutMs);
  } catch (err) {
    logger.error({ err, source: ctx.source }, "[clamav] clamd injoignable, téléversement refusé");
    return unavailable;
  }

  if (/OK$/.test(reply)) return { ok: true };

  const found = /^stream:\s*(.+?)\s+FOUND$/.exec(reply);
  if (found) {
    auditLog("upload_malware_blocked", ctx.userId, {
      fileName: ctx.fileName.slice(0, 255),
      virusName: found[1],
      source: ctx.source,
    });
    logger.warn({ source: ctx.source, virusName: found[1] }, "[clamav] fichier infecté refusé");
    return { ok: false, status: 422, error: "Fichier refusé : contenu malveillant détecté" };
  }

  if (/size limit exceeded/i.test(reply)) {
    logger.error(
      { source: ctx.source, size: buffer.length },
      "[clamav] StreamMaxLength de clamd inférieur à CLAMD_MAX_BYTES : relever StreamMaxLength",
    );
    return {
      ok: false,
      status: 413,
      error: "Fichier au-delà de la limite d'analyse antivirus (StreamMaxLength), fichier refusé",
    };
  }

  logger.error({ reply, source: ctx.source }, "[clamav] réponse clamd inattendue, téléversement refusé");
  return unavailable;
}
