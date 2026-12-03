import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import logger from "@/lib/logger";

export const GENERIC_ERROR_MESSAGE = "Une erreur interne est survenue.";

interface SafeErrorOptions {
  /** Étiquette de la route, pour retrouver l'entrée dans les journaux. */
  context: string;
  status?: number;
  /** Message affichable à l'appelant (jamais issu de l'exception). */
  message?: string;
  /** Champs additionnels sûrs (ex. code classé). */
  extra?: Record<string, unknown>;
}

/**
 * Réponse d'erreur sans fuite : la pile et le message d'origine restent dans
 * les journaux serveur, l'appelant reçoit un message générique et un
 * identifiant de corrélation.
 */
export function safeErrorResponse(err: unknown, opts: SafeErrorOptions): NextResponse {
  const errorId = randomUUID();
  logger.error(
    {
      errorId,
      context: opts.context,
      err:
        err instanceof Error
          ? { name: err.name, message: err.message, stack: err.stack }
          : { message: String(err) },
    },
    `[${opts.context}] erreur ${errorId}`
  );
  return NextResponse.json(
    { error: opts.message ?? GENERIC_ERROR_MESSAGE, errorId, ...opts.extra },
    { status: opts.status ?? 500 }
  );
}

export type MailErrorCode = "auth" | "connexion" | "tls" | "inconnue";

/** Classe une erreur d'envoi/vérification d'e-mail sans exposer son texte. */
export function classifyMailError(err: unknown): MailErrorCode {
  const code = String((err as { code?: unknown })?.code ?? "");
  const msg = err instanceof Error ? err.message : String(err);
  if (code === "EAUTH" || /auth|api key|unauthorized|invalid.*key/i.test(msg)) return "auth";
  if (/tls|ssl|certificate|cert/i.test(msg) || code.startsWith("ESOCKET")) return "tls";
  if (["ECONNREFUSED", "ECONNECTION", "ETIMEDOUT", "ENOTFOUND", "ECONNRESET", "EDNS"].includes(code)) {
    return "connexion";
  }
  return "inconnue";
}

export const MAIL_ERROR_LABELS: Record<MailErrorCode, string> = {
  auth: "authentification refusée",
  connexion: "connexion impossible",
  tls: "échec TLS",
  inconnue: "erreur inconnue",
};
