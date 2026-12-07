import pino from "pino";
import { redactValue, sanitizeLogString, REDACTED } from "@/lib/log/sanitize";
import { shipperFromEnv } from "@/lib/log/ship";

/**
 * Journal applicatif : JSON structuré sur la sortie standard, horodatage ISO 8601,
 * niveau en clair. Tout argument passe par le filtre de rédaction (secrets, jetons,
 * en-têtes d'authentification) et la neutralisation des retours à la ligne et
 * caractères de contrôle. Expédition optionnelle vers un collecteur : voir `log/ship.ts`.
 */
const level = process.env.LOG_LEVEL || (process.env.NODE_ENV === "production" ? "info" : "debug");

const REDACT_PATHS = [
  "password",
  "*.password",
  "token",
  "*.token",
  "secret",
  "*.secret",
  "authorization",
  "cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "headers.authorization",
  "headers.cookie",
];

export function buildLoggerOptions(): pino.LoggerOptions {
  return {
    level,
    base: { service: "loriax-app" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label: string) => ({ level: label }) },
    redact: { paths: REDACT_PATHS, censor: REDACTED },
    hooks: {
      logMethod(args, method) {
        const safe = args.map((a, i) => {
          if (typeof a === "string") return sanitizeLogString(a);
          if (i === 0 && a && typeof a === "object") return redactValue(a);
          return a;
        });
        return method.apply(this, safe as Parameters<typeof method>);
      },
    },
  };
}

const shipper = shipperFromEnv();

export const logger = shipper
  ? pino(
      buildLoggerOptions(),
      pino.multistream([
        { stream: process.stdout },
        { stream: { write: (line: string) => shipper.write(line) } as unknown as NodeJS.WritableStream },
      ]),
    )
  : pino(buildLoggerOptions());

/** Vide la file d'expédition avant l'arrêt du processus (V16.4.3) ; sans expéditeur, rend immédiatement. */
export async function shutdownLogShipping(timeoutMs = 3_000): Promise<void> {
  await shipper?.shutdown(timeoutMs);
}

export default logger;
