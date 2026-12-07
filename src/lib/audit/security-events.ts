import { auditLog } from "@/lib/audit/log";
import { getClientIpOrNull } from "@/lib/rate-limit";
import { readRequestId } from "@/lib/log/sanitize";
import { logFingerprint } from "@/lib/log/fingerprint";

/**
 * Événements de sécurité journalisés (ASVS V16.3.1, V16.3.2).
 * Le champ `action` de `audit_logs` reçoit ce type ; le résultat est dans `details.result`.
 */
export type SecurityEventType =
  | "login_success"
  | "login_failed"
  | "login_rate_limited"
  | "logout"
  | "mfa_success"
  | "mfa_failed"
  | "mfa_locked"
  | "mfa_factor_added"
  | "mfa_factor_removed"
  | "mfa_reset_by_admin"
  | "mfa_enroll_code_issued"
  | "password_reset"
  | "password_force_reset"
  | "password_change"
  | "sessions_revoked"
  | "user_suspended"
  | "user_reactivated"
  | "session_revoked_by_user"
  | "role_changed"
  | "user_created"
  | "user_deleted"
  | "access_denied"
  | "api_key_failed"
  | "ai_provider_locality_changed";

export type SecurityEventResult = "success" | "failure" | "denied";

export interface SecurityEventOptions {
  /** Identifiant de l'acteur ; `null` quand le compte est inconnu ou non authentifié. */
  userId?: string | null;
  result: SecurityEventResult;
  /** Adresse saisie : n'est JAMAIS écrite en clair, seulement son empreinte. */
  email?: string;
  /** Requête d'origine, pour l'adresse cliente et le user-agent (tronqué). */
  request?: unknown;
  /** Cible de l'événement (type:identifiant), journalisée en structure. */
  target?: string;
  /** Données propres à l'événement (jamais de mot de passe ni de jeton). */
  details?: Record<string, unknown>;
}

function readUserAgent(request: unknown): string | undefined {
  const req = request as { headers?: { get?: (n: string) => string | null } } | undefined;
  if (typeof req?.headers?.get !== "function") return undefined;
  const ua = req.headers.get("user-agent");
  return ua ? ua.slice(0, 120) : undefined;
}

function readIp(request: unknown): string | undefined {
  const req = request as { headers?: { get?: unknown } } | undefined;
  if (typeof req?.headers?.get !== "function") return undefined;
  return getClientIpOrNull(request as Request) ?? undefined;
}

/** Événements qu'un client anonyme peut provoquer à volonté : plafonnés par clé. */
const THROTTLED_EVENTS = new Set<SecurityEventType>([
  "login_failed",
  "login_rate_limited",
  "access_denied",
  "api_key_failed",
  "mfa_failed",
  "mfa_locked",
]);
export const SECURITY_EVENT_WINDOW_MS = 60_000;
export const SECURITY_EVENT_MAX_PER_WINDOW = 5;
/** Plafond global par type et par fenêtre : borne le journal même si l'attaquant fait tourner ses adresses. */
export const SECURITY_EVENT_GLOBAL_MAX_PER_WINDOW = 200;
export const SECURITY_EVENT_MAX_KEYS = 10_000;
/** Plafond par préfixe d'adresse (/24 en IPv4, /64 en IPv6), type par type : la rotation d'adresses dans un même bloc ne contourne pas le plafond par clé. */
export const SECURITY_EVENT_PREFIX_MAX_PER_WINDOW = 50;
export const SECURITY_EVENT_MAX_PREFIXES = 5_000;

const throttle = new Map<string, { windowStart: number; count: number; suppressed: number }>();
const prefixThrottle = new Map<string, { windowStart: number; count: number }>();
const globalThrottle = new Map<SecurityEventType, { windowStart: number; count: number }>();

/** Réservé aux tests. */
export function __resetSecurityEventThrottleForTests(): void {
  throttle.clear();
  prefixThrottle.clear();
  globalThrottle.clear();
}

/** Préfixe d'agrégation d'une adresse : /24 (IPv4) ou /64 (IPv6) ; `null` si l'adresse n'est pas reconnue. */
export function addressPrefix(ip: string | undefined): string | null {
  if (!ip) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.split(".").slice(0, 3).join(".") + ".0/24";
  if (ip.includes(":")) {
    const [head, tail = ""] = ip.toLowerCase().split("::");
    const left = head ? head.split(":") : [];
    const right = tail ? tail.split(":") : [];
    const groups = ip.includes("::")
      ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right]
      : left;
    if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
    return groups.slice(0, 4).map((g) => g.padStart(4, "0")).join(":") + "::/64";
  }
  return null;
}

/** Insère en dernière position (la plus récente) et évince les plus anciennes au-delà de `max` (LRU). */
function lruSet<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value as K;
    map.delete(oldest);
  }
}

function globalCapAllows(type: SecurityEventType, now: number): boolean {
  let g = globalThrottle.get(type);
  if (!g || now - g.windowStart >= SECURITY_EVENT_WINDOW_MS) {
    g = { windowStart: now, count: 0 };
    globalThrottle.set(type, g);
  }
  g.count++;
  return g.count <= SECURITY_EVENT_GLOBAL_MAX_PER_WINDOW;
}

function prefixCapAllows(type: SecurityEventType, prefix: string | null, now: number): boolean {
  if (!prefix) return true;
  const key = `${type}|${prefix}`;
  let p = prefixThrottle.get(key);
  if (!p || now - p.windowStart >= SECURITY_EVENT_WINDOW_MS) p = { windowStart: now, count: 0 };
  p.count++;
  lruSet(prefixThrottle, key, p, SECURITY_EVENT_MAX_PREFIXES);
  return p.count <= SECURITY_EVENT_PREFIX_MAX_PER_WINDOW;
}

/**
 * Plafonne les événements répétables par clé (type + adresse + compte), par
 * préfixe d'adresse, puis globalement, sur une fenêtre. Les tables sont bornées
 * et évincent les entrées les moins récemment utilisées : une saturation ne
 * remet jamais un compteur actif à zéro tant qu'il est touché, et une clé inconnue
 * n'est jamais supprimée du seul fait que la table est pleine. Rend `null` pour
 * supprimer l'événement, sinon le nombre d'événements supprimés pendant la fenêtre
 * précédente (0 si aucun).
 */
function throttleEvent(type: SecurityEventType, ip: string | undefined, userId: string | null | undefined): number | null {
  if (!THROTTLED_EVENTS.has(type)) return 0;
  const key = `${type}|${ip ?? "noip"}|${userId ?? ""}`;
  const now = Date.now();
  let entry = throttle.get(key);
  let carried = 0;
  if (!entry || now - entry.windowStart >= SECURITY_EVENT_WINDOW_MS) {
    carried = entry?.suppressed ?? 0;
    entry = { windowStart: now, count: 0, suppressed: 0 };
  }
  entry.count++;
  lruSet(throttle, key, entry, SECURITY_EVENT_MAX_KEYS);
  if (entry.count > SECURITY_EVENT_MAX_PER_WINDOW) {
    entry.suppressed++;
    return null;
  }
  if (!prefixCapAllows(type, addressPrefix(ip), now)) {
    entry.suppressed++;
    return null;
  }
  if (!globalCapAllows(type, now)) return null;
  return carried;
}

/**
 * Journalise un événement de sécurité. Ne lève jamais et ne bloque pas :
 * `auditLog` est déjà en écriture sans attente, et tout échec est avalé ici.
 */
export function auditSecurity(type: SecurityEventType, opts: SecurityEventOptions): void {
  try {
    const ip = readIp(opts.request);
    const carried = throttleEvent(type, ip, opts.userId);
    if (carried === null) return;
    const details: Record<string, unknown> = { result: opts.result, ...opts.details };
    if (carried > 0) details.suppressedInPreviousWindow = carried;
    if (opts.email) details.emailHash = logFingerprint(opts.email.toLowerCase().trim());
    const userAgent = readUserAgent(opts.request);
    if (userAgent) details.userAgent = userAgent;
    auditLog(type, opts.userId ?? null, details, ip, {
      outcome: opts.result,
      target: opts.target,
      requestId: readRequestId(opts.request),
    });
  } catch {
    // La journalisation ne doit jamais faire échouer la requête.
  }
}

/** Préfixe affichable d'une clé d'API présentée : jamais la clé complète, rien si le format n'est pas celui d'une clé. */
export function apiKeyPrefixForLog(presented: string): string | undefined {
  return presented.startsWith("lrx_") ? presented.slice(0, 12) : undefined;
}

/**
 * Journalise le refus d'une clé d'API (ASVS V16.3.2) : raison et préfixe de la clé
 * seulement, jamais la clé. `userId` est renseigné quand la clé existe.
 */
export function auditApiKeyFailure(
  presentedKey: string,
  reason: string,
  request: unknown,
  userId: string | null = null,
): void {
  const keyPrefix = apiKeyPrefixForLog(presentedKey);
  auditSecurity("api_key_failed", {
    userId,
    result: "failure",
    request,
    target: keyPrefix ? `api_key:${keyPrefix}` : undefined,
    details: { reason, ...(keyPrefix ? { keyPrefix } : {}) },
  });
}
