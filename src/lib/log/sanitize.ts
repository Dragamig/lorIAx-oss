/**
 * Neutralisation et rédaction des données écrites dans les journaux
 * (ASVS V16.4.1, V16.2.5, V14.1.1). Module sans dépendance : utilisable côté proxy
 * (Edge) comme côté serveur Node.
 */

/** Longueur maximale d'une chaîne journalisée. */
export const LOG_STRING_MAX = 2000;
/** Profondeur maximale de parcours d'un objet journalisé. */
export const LOG_MAX_DEPTH = 6;
export const REDACTED = "[REDACTED]";

// Caractères de contrôle C0 (hors rien : tout est neutralisé, y compris \n \r \t), DEL, C1,
// séparateurs de ligne et de paragraphe Unicode, contrôles bidirectionnels.
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * Remplace retours à la ligne et caractères de contrôle par une séquence visible
 * (`\n`, `\r`, `\t`, `\xNN`, `\uNNNN`), tronque les chaînes trop longues : une
 * valeur contrôlée par l'attaquant ne peut ni fabriquer une fausse ligne de journal
 * ni masquer la suite d'une vraie.
 */
export function neutralizeLogString(value: string, max = LOG_STRING_MAX): string {
  let out = value.replace(CONTROL_RE, (c) => {
    if (c === "\n") return "\\n";
    if (c === "\r") return "\\r";
    if (c === "\t") return "\\t";
    const code = c.charCodeAt(0);
    return code <= 0xff ? `\\x${code.toString(16).padStart(2, "0")}` : `\\u${code.toString(16).padStart(4, "0")}`;
  });
  if (out.length > max) out = `${out.slice(0, max)}…[tronqué ${out.length - max}]`;
  return out;
}

/** Noms de clés dont la valeur n'est jamais journalisée. */
const SENSITIVE_KEY_RE =
  /pass(?!ed|es|ing|age|through)(word|wd|phrase)?|pwd|secret|access[-_]?key|encryption[-_]?key|seed|private|pem|mfa|token|authorization|cookie|api[-_]?key|private[-_]?key|credential|signature|otp|totp|backup[-_]?codes?|recovery|bearer|jwt|csrf|set-cookie|client[-_]?secret|session[-_]?id|^sid$/i;
/** Exceptions : champs dont le nom ressemble à un secret mais qui n'en sont pas. */
const SAFE_KEY_RE = /^(tokens?(Used|Count|Limit|Budget|Total)|token(s)?(Input|Output|Prompt|Completion)|(max|input|output|total|prompt|completion)Tokens?|passwordPolicy|hasPassword|passwordChanged(At)?|tokenType|bypass\w*|mfa(Enabled|Required|Enforced|Method|Type|Status|Policy)|hasMfa)$/;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key) && !SAFE_KEY_RE.test(key);
}

// Motifs de secrets reconnus dans une chaîne libre (message, URL, en-tête collé).
const VALUE_PATTERNS: Array<[RegExp, string]> = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, REDACTED],
  [/\b(sk|pk|rk|whsec|xox[abp])[-_][A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\blrx_[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/([?&;](?:token|access_token|refresh_token|api[-_]?key|apikey|key|secret|password|code|sig|signature)=)[^&\s"']+/gi, `$1${REDACTED}`],
  [/\b([\w-]*(?:token|password|passwd|pwd|secret|api[-_]?key|access[-_]?key|encryption[-_]?key|private[-_]?key|authorization))(\s*[=:]\s*)(?!\[REDACTED\])[^\s&,;"']+/gi, `$1$2${REDACTED}`],
  [/(["'])(password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|encryption[-_]?key|private[-_]?key|passwordHash|mfaSeed)\1\s*:\s*"(?:[^"\\]|\\.)*"/gi, `$1$2$1:"${REDACTED}"`],
  [/\b(password|passwd|pwd|secret|api[-_]?key|access[-_]?key|encryption[-_]?key|private[-_]?key)(\s*[=:]\s*)(?:"[^"]*"|'[^']*')/gi, `$1$2${REDACTED}`],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  [/\b((?:Set-)?Cookie\s*:\s*)[^\n\r]+/gi, `$1${REDACTED}`],
  [/\b(postgres(?:ql)?|mysql|redis|amqp|mongodb(?:\+srv)?):\/\/([^:\s/@]+):([^@\s/]+)@/gi, `$1://$2:${REDACTED}@`],
];

/** Chaîne neutralisée (contrôles) puis expurgée des motifs de secrets. */
export function sanitizeLogString(value: string): string {
  let out = value;
  for (const [re, repl] of VALUE_PATTERNS) out = out.replace(re, repl);
  return neutralizeLogString(out);
}

/**
 * Copie profonde expurgée : valeurs des clés sensibles remplacées, chaînes
 * neutralisées, profondeur et cycles bornés. Les `Error` sont réduites à
 * nom, message et pile neutralisés.
 */
export function redactValue(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === "string") return sanitizeLogString(value);
  if (value === null || typeof value !== "object") {
    return typeof value === "bigint" ? value.toString() : value;
  }
  if (value instanceof Date) return value;
  if (seen.has(value)) return "[Circular]";
  if (depth >= LOG_MAX_DEPTH) return "[Truncated]";
  seen.add(value);
  if (value instanceof Error) {
    const e = value as Error & { code?: unknown };
    return {
      type: e.name,
      message: sanitizeLogString(e.message),
      ...(e.code !== undefined ? { code: redactValue(e.code, depth + 1, seen) } : {}),
      ...(e.stack ? { stack: sanitizeLogString(e.stack) } : {}),
    };
  }
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redactValue(v, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[neutralizeLogString(k, 100)] = isSensitiveKey(k) ? REDACTED : redactValue(v, depth + 1, seen);
  }
  return out;
}

/** Identifiant de requête accepté tel quel (sinon régénéré) : jamais de contrôle ni de séparateur. */
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

export function isValidRequestId(value: string | null | undefined): value is string {
  return typeof value === "string" && REQUEST_ID_RE.test(value);
}

export function newRequestId(): string {
  return globalThis.crypto.randomUUID();
}

/** Identifiant de requête lu dans les en-têtes (`x-request-id`), `undefined` s'il est absent ou invalide. */
export function readRequestId(request: unknown): string | undefined {
  const req = request as { headers?: { get?: (n: string) => string | null } } | undefined;
  if (typeof req?.headers?.get !== "function") return undefined;
  const id = req.headers.get("x-request-id");
  return isValidRequestId(id) ? id : undefined;
}
