import { auditLog } from "@/lib/audit/log";
import { authIdentityBucket, getClientIpOrNull } from "@/lib/rate-limit";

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
  | "password_reset"
  | "password_force_reset"
  | "sessions_revoked"
  | "role_changed"
  | "user_created"
  | "user_deleted"
  | "access_denied"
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
  "mfa_failed",
  "mfa_locked",
]);
export const SECURITY_EVENT_WINDOW_MS = 60_000;
export const SECURITY_EVENT_MAX_PER_WINDOW = 5;
/** Plafond global par type et par fenêtre : borne le journal même si l'attaquant fait tourner ses adresses. */
export const SECURITY_EVENT_GLOBAL_MAX_PER_WINDOW = 200;
export const SECURITY_EVENT_MAX_KEYS = 10_000;
const SWEEP_MIN_INTERVAL_MS = 1_000;

const throttle = new Map<string, { windowStart: number; count: number; suppressed: number }>();

const globalThrottle = new Map<SecurityEventType, { windowStart: number; count: number }>();
let lastSweepAt = 0;

/** Réservé aux tests. */
export function __resetSecurityEventThrottleForTests(): void {
  throttle.clear();
  globalThrottle.clear();
  lastSweepAt = 0;
}

/** Évince les entrées dont la fenêtre est échue (au plus une fois par seconde). */
function sweepExpired(now: number): void {
  if (now - lastSweepAt < SWEEP_MIN_INTERVAL_MS) return;
  lastSweepAt = now;
  for (const [k, e] of throttle) {
    if (now - e.windowStart >= SECURITY_EVENT_WINDOW_MS) throttle.delete(k);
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

/**
 * Plafonne les événements répétables par clé (type + adresse + compte) et par
 * fenêtre. Rend `null` pour supprimer l'événement, sinon le nombre d'événements
 * supprimés pendant la fenêtre précédente (0 si aucun).
 */
function throttleEvent(type: SecurityEventType, ip: string | undefined, userId: string | null | undefined): number | null {
  if (!THROTTLED_EVENTS.has(type)) return 0;
  const key = `${type}|${ip ?? "noip"}|${userId ?? ""}`;
  const now = Date.now();
  let entry = throttle.get(key);
  let carried = 0;
  if (!entry || now - entry.windowStart >= SECURITY_EVENT_WINDOW_MS) {
    carried = entry?.suppressed ?? 0;
    if (!entry && throttle.size >= SECURITY_EVENT_MAX_KEYS) {
      sweepExpired(now);
      // Table saturée de fenêtres actives : jamais d'effacement global (il remettrait
      // tous les compteurs à zéro), la clé inconnue est supprimée.
      if (throttle.size >= SECURITY_EVENT_MAX_KEYS) return null;
    }
    entry = { windowStart: now, count: 0, suppressed: 0 };
    throttle.set(key, entry);
  }
  entry.count++;
  if (entry.count > SECURITY_EVENT_MAX_PER_WINDOW) {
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
    if (opts.email) details.emailHash = authIdentityBucket(opts.email.toLowerCase().trim());
    const userAgent = readUserAgent(opts.request);
    if (userAgent) details.userAgent = userAgent;
    auditLog(type, opts.userId ?? null, details, ip);
  } catch {
    // La journalisation ne doit jamais faire échouer la requête.
  }
}
