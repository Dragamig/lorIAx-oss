/**
 * Contrôle d'origine des écritures sur /api/* (ASVS V3.5.1, V3.5.2).
 *
 * Fonction pure, appelée par src/proxy.ts. Défense en profondeur contre le
 * CSRF, en plus de SameSite sur le cookie de session :
 *  1. toute méthode non sûre dont l'en-tête Origin diffère de l'origine de
 *     l'application est refusée ; Sec-Fetch-Site: cross-site aussi ;
 *  2. sans Origin ni Sec-Fetch-Site, seule une requête portant un Bearer lrx_
 *     (clé API) ou relevant d'une exception passe ;
 *  3. une écriture authentifiée par cookie doit porter un corps JSON
 *     (une requête « simple » inter-sites ne peut pas envoyer application/json
 *     sans préalable CORS) ; multipart/form-data n'est admis que sur les
 *     routes d'upload listées.
 */

export interface WriteOriginConfig {
  /** Origines de l'application (ex. https://app.example.com), issues de NEXTAUTH_URL / APP_URL. */
  appOrigins: string[];
}

export type WriteOriginResult = { ok: true } | { ok: false; reason: string };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Préfixes dispensés du contrôle : appelants non navigateurs ou routes qui
 * portent leur propre authentification (secret, jeton, Bearer, CSRF NextAuth).
 */
export const WRITE_ORIGIN_EXEMPT_PREFIXES: readonly string[] = [
  "/api/caldav/", // clients CalDAV, Basic/Bearer
  "/api/cron/", // crons, CRON_SECRET
  "/api/calendar-reminders", // cron, CRON_SECRET
  "/api/internal/", // appels inter-services, secret partagé
  "/api/automations/hook/", // webhook entrant des automatismes, jeton dans l'URL
  "/api/integrations/tally/webhook", // webhook Tally, signature
  "/api/public/", // formulaires et jetons publics, sans session
  // NextAuth : contrôle CSRF propre (jeton csrf + cookie), appelé en form-urlencoded.
  "/api/auth/callback/",
  "/api/auth/signin",
  "/api/auth/signout",
  "/api/auth/csrf",
  "/api/auth/session",
  "/api/auth/providers",
  "/api/auth/error",
];

/** Routes qui reçoivent un FormData (multipart) du navigateur. */
export const MULTIPART_UPLOAD_PATTERNS: readonly RegExp[] = [
  /^\/api\/admin\/images$/,
  /^\/api\/attachments$/,
  /^\/api\/mail\/attachments$/,
  /^\/api\/media$/,
  /^\/api\/media\/[^/]+\/retouch$/,
  /^\/api\/media\/[^/]+\/versions$/,
  /^\/api\/meeting-rooms\/[^/]+\/upload$/,
  /^\/api\/setup\/upload$/,
  /^\/api\/studio\/images$/,
  /^\/api\/user\/avatar$/,
  /^\/api\/video\/upload$/,
  /^\/api\/voice-notes\/[^/]+\/audio$/,
];

function isExempt(pathname: string): boolean {
  return WRITE_ORIGIN_EXEMPT_PREFIXES.some((p) => (p.endsWith("/") ? pathname.startsWith(p) : pathname === p || pathname.startsWith(p + "/")));
}

function normalizeOrigin(value: string): string | null {
  try {
    const u = new URL(value);
    return u.origin;
  } catch {
    return null;
  }
}

/** Origine vue par le serveur derrière le reverse proxy (x-forwarded-* puis Host). */
function requestOrigin(request: Request, url: URL): string | null {
  const fwdHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = fwdHost || request.headers.get("host")?.trim() || url.host;
  const fwdProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = fwdProto === "http" || fwdProto === "https" ? fwdProto : url.protocol.replace(":", "");
  return normalizeOrigin(`${proto}://${host}`);
}

function hasSessionCookie(cookie: string | null): boolean {
  return /(?:^|;\s*)(?:__Secure-|__Host-)?(?:authjs|next-auth)\.session-token/i.test(cookie ?? "");
}

function isJsonContentType(ct: string): boolean {
  const type = ct.split(";")[0].trim().toLowerCase();
  return type === "application/json" || type.endsWith("+json");
}

export function checkWriteOrigin(request: Request, config: WriteOriginConfig): WriteOriginResult {
  const method = request.method.toUpperCase();
  if (SAFE_METHODS.has(method)) return { ok: true };

  const url = new URL(request.url);
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/")) return { ok: true };
  if (isExempt(pathname)) return { ok: true };

  const headers = request.headers;
  const authorization = headers.get("authorization") ?? "";
  // Seule une clé d'API (Bearer lrx_) sans cookie de session est dispensée : un en-tête
  // Authorization ne peut pas être posé par une page tierce sans CORS. Les autres Bearer
  // légitimes (CalDAV, crons, appels internes) relèvent des préfixes exemptés ci-dessus.
  if (/^Bearer\s+lrx_\S+/i.test(authorization) && !hasSessionCookie(headers.get("cookie"))) return { ok: true };

  const origin = headers.get("origin");
  const fetchSite = headers.get("sec-fetch-site");

  if (fetchSite && fetchSite.toLowerCase() === "cross-site") {
    return { ok: false, reason: "cross-site" };
  }

  if (origin !== null) {
    const normalized = origin === "null" ? null : normalizeOrigin(origin);
    const allowed = new Set<string>();
    for (const o of config.appOrigins) {
      const n = normalizeOrigin(o);
      if (n) allowed.add(n);
    }
    const own = requestOrigin(request, url);
    if (own) allowed.add(own);
    if (!normalized || !allowed.has(normalized)) return { ok: false, reason: "origin-mismatch" };
  } else if (!fetchSite) {
    return { ok: false, reason: "no-origin" };
  } else if (!["same-origin", "none"].includes(fetchSite.toLowerCase())) {
    // Sans Origin, seul same-origin (ou none, saisie directe) est admis ; same-site non.
    return { ok: false, reason: "same-site-no-origin" };
  }

  // Écriture authentifiée par cookie : corps JSON exigé (ou multipart sur upload).
  const contentType = headers.get("content-type");
  if (contentType) {
    const type = contentType.split(";")[0].trim().toLowerCase();
    const isMultipart = type === "multipart/form-data";
    const uploadOk = isMultipart && MULTIPART_UPLOAD_PATTERNS.some((re) => re.test(pathname));
    if (!isJsonContentType(contentType) && !uploadOk) {
      return { ok: false, reason: "content-type" };
    }
  }
  return { ok: true };
}

/** Origines de l'application depuis l'environnement. */
export function appOriginsFromEnv(env: Record<string, string | undefined> = process.env): string[] {
  const out: string[] = [];
  for (const v of [env.NEXTAUTH_URL, env.APP_URL]) {
    const n = v ? normalizeOrigin(v) : null;
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}
