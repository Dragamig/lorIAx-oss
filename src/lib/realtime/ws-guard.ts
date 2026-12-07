import type { IncomingHttpHeaders } from "http";
import { z } from "zod";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { appOriginsFromEnv } from "@/lib/security/write-origin";

/**
 * Garde-fous des canaux WebSocket (ASVS V4.4.2, V17.3.1, V17.3.2) : contrôle
 * d'origine à l'upgrade, plafond de taille des messages, limite de débit par
 * adresse et par connexion, schéma des messages de chat.
 *
 * Module sans dépendance à Next (jamais `next/headers`) : importé par server.ts.
 */

/** Code de fermeture (plage privée 4xxx) pour un dépassement de débit. */
export const WS_RATE_LIMIT_CLOSE_CODE = 4429;
/** Code de fermeture pour une session ou un droit qui n'existe plus. */
export const WS_REVOKED_CLOSE_CODE = 4401;

const DEFAULT_CHAT_MAX_PAYLOAD = 64 * 1024;
const DEFAULT_COLLAB_MAX_PAYLOAD = 16 * 1024 * 1024;

function envInt(name: string, fallback: number): number {
  const n = parseInt(process.env[name] ?? "", 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Taille maximale d'un message du canal de chat (octets). */
export function chatMaxPayload(): number {
  return envInt("WS_CHAT_MAX_PAYLOAD_BYTES", DEFAULT_CHAT_MAX_PAYLOAD);
}

/** Taille maximale d'un message du canal de collaboration (octets). */
export function collabMaxPayload(): number {
  return envInt("WS_COLLAB_MAX_PAYLOAD_BYTES", DEFAULT_COLLAB_MAX_PAYLOAD);
}

function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export interface WsOriginInput {
  headers: IncomingHttpHeaders;
  /** Origines de l'application (NEXTAUTH_URL, APP_URL). */
  appOrigins?: string[];
  production?: boolean;
}

function first(h: string | string[] | undefined): string | undefined {
  const v = Array.isArray(h) ? h[0] : h;
  return v?.split(",")[0]?.trim() || undefined;
}

/**
 * Autorise l'upgrade si l'en-tête `Origin` est celui de l'application ou celui
 * vu par le serveur derrière le proxy (sous-domaines d'organisation compris).
 * Un navigateur envoie toujours `Origin` sur un WebSocket : son absence est
 * refusée en production. En développement sans origine configurée, tout passe.
 */
export function checkWsOrigin(input: WsOriginInput): { ok: true } | { ok: false; reason: string } {
  const production = input.production ?? process.env.NODE_ENV === "production";
  const origin = first(input.headers.origin);
  const configured = (input.appOrigins ?? appOriginsFromEnv())
    .map((o) => normalizeOrigin(o))
    .filter((o): o is string => !!o);

  if (!origin) {
    return production ? { ok: false, reason: "no-origin" } : { ok: true };
  }
  const normalized = origin === "null" ? null : normalizeOrigin(origin);
  if (!normalized) return { ok: false, reason: "origin-mismatch" };

  const allowed = new Set(configured);
  const host = first(input.headers["x-forwarded-host"]) || first(input.headers.host);
  if (host) {
    const proto = first(input.headers["x-forwarded-proto"]);
    const scheme = proto === "http" || proto === "https" ? proto : normalized.startsWith("https:") ? "https" : "http";
    const own = normalizeOrigin(`${scheme}://${host}`);
    if (own) allowed.add(own);
  }
  if (!production && allowed.size === 0) return { ok: true };
  return allowed.has(normalized) ? { ok: true } : { ok: false, reason: "origin-mismatch" };
}

/** Adresse cliente d'un upgrade, par `TRUSTED_PROXY_COUNT` (null si la chaîne est incomplète). */
export function wsClientIp(headers: IncomingHttpHeaders, remoteAddress?: string | null): string | null {
  const h = new Headers();
  const fwd = headers["x-forwarded-for"];
  if (fwd) h.set("x-forwarded-for", Array.isArray(fwd) ? fwd.join(",") : fwd);
  return clientIpFromHeaders(h) ?? remoteAddress ?? null;
}

interface Window {
  start: number;
  count: number;
}

/** Limiteur à fenêtre fixe, sans minuteur, horloge injectable. */
export function createWindowLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const states = new Map<string, Window>();
  return {
    allow(key: string): boolean {
      const t = now();
      let w = states.get(key);
      if (!w || t - w.start >= windowMs) {
        w = { start: t, count: 0 };
        states.set(key, w);
        if (states.size > 10_000) {
          for (const [k, v] of states) if (t - v.start >= windowMs) states.delete(k);
        }
      }
      w.count += 1;
      return w.count <= limit;
    },
    release(key: string): void {
      states.delete(key);
    },
    size: () => states.size,
  };
}

/** Nouvelles connexions par adresse et par minute (`WS_UPGRADES_PER_MINUTE`, défaut 60). */
export function createUpgradeLimiter(now?: () => number) {
  return createWindowLimiter(envInt("WS_UPGRADES_PER_MINUTE", 60), 60_000, now);
}

/** Débit des messages du chat, par connexion et par type. */
export const CHAT_RATE_PER_MINUTE = { message: 30, typing: 120, read: 120, auth: 5 } as const;

export function createChatMessageLimiter(now?: () => number) {
  const limiters = {
    message: createWindowLimiter(CHAT_RATE_PER_MINUTE.message, 60_000, now),
    typing: createWindowLimiter(CHAT_RATE_PER_MINUTE.typing, 60_000, now),
    read: createWindowLimiter(CHAT_RATE_PER_MINUTE.read, 60_000, now),
    auth: createWindowLimiter(CHAT_RATE_PER_MINUTE.auth, 60_000, now),
  };
  return {
    allow(connectionKey: string, type: keyof typeof limiters): boolean {
      return limiters[type].allow(connectionKey);
    },
    release(connectionKey: string): void {
      for (const l of Object.values(limiters)) l.release(connectionKey);
    },
  };
}

/** Contenu maximal d'un message de chat (caractères). */
export const CHAT_CONTENT_MAX = 10_000;

const uuid = z.string().uuid();

export const chatWsMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("auth"), token: z.string().min(1).max(4096) }),
  z.object({ type: z.literal("message"), channelId: uuid, content: z.string().min(1).max(CHAT_CONTENT_MAX) }),
  z.object({ type: z.literal("typing"), channelId: uuid }),
  z.object({ type: z.literal("read"), channelId: uuid }),
]);

export type ChatWsMessage = z.infer<typeof chatWsMessageSchema>;

/** Chemins WebSocket servis par l'application. */
export const WS_PATHS = ["/ws/chat", "/ws/collab"] as const;
