/**
 * Journalisation centrale des refus 401/403 rendus en ligne par les routes (ASVS V16.3.2).
 *
 * `NextResponse.json` délègue à `Response.json` (global, partagé par tous les bundles) :
 * l'envelopper une fois au démarrage (`instrumentation.ts`, runtime Node) couvre toutes
 * les routes sans les modifier une à une. Chaque refus devient un événement
 * `access_denied` (adresse, agent, identifiant de requête, statut), plafonné par le
 * limiteur d'événements de sécurité. Les en-têtes de la requête courante sont lus
 * dynamiquement : ce module n'importe `next/headers` qu'à l'exécution, jamais statiquement.
 *
 * Interrupteur : `LOG_DENIED_RESPONSES=false` désactive l'enveloppe.
 */

type HeaderReader = { get(name: string): string | null };
export interface DeniedResponseDeps {
  readHeaders: () => Promise<HeaderReader>;
  audit: (status: number, headers: HeaderReader) => void | Promise<void>;
}

/** Compteurs et signal : un échec systématique (en-têtes illisibles) ne doit pas rester silencieux. */
const counters = { audited: 0, failed: 0 };
let lastWarn = 0;

export function deniedResponseStats(): { audited: number; failed: number } {
  return { ...counters };
}

export function resetDeniedResponseStats(): void {
  counters.audited = 0;
  counters.failed = 0;
  lastWarn = 0;
}

function noteFailure(reason: string): void {
  counters.failed++;
  const now = Date.now();
  if (lastWarn !== 0 && now - lastWarn < 60_000) return;
  lastWarn = now;
  process.stderr.write(
    `[denied-responses] refus 401/403 non journalisé (${reason}) : ${counters.failed} échec(s), ${counters.audited} refus journalisé(s)\n`,
  );
}

/** Sonde de démarrage : `next/headers` doit être importable depuis la couche d'instrumentation. */
export async function probeDeniedResponseAudit(): Promise<boolean> {
  try {
    const mod = await import("next/headers");
    if (typeof mod.headers !== "function") throw new Error("headers() absent");
    return true;
  } catch (err) {
    process.stderr.write(
      `[denied-responses] next/headers inutilisable (${(err as Error).message}) : refus 401/403 non journalisés par l'enveloppe\n`,
    );
    return false;
  }
}

const INSTALLED = Symbol.for("loriax.deniedResponseAudit");

async function defaultReadHeaders(): Promise<HeaderReader> {
  const { headers } = await import("next/headers");
  return (await headers()) as unknown as HeaderReader;
}

/** Acteur, sans accès base : identifiant du jeton de session signé s'il est lisible, sinon null. */
async function actorFromHeaders(headers: HeaderReader): Promise<string | null> {
  try {
    const cookie = headers.get("cookie");
    const secret = process.env.NEXTAUTH_SECRET;
    if (!cookie || !secret) return null;
    const [{ getToken }, { sessionCookieName }] = await Promise.all([
      import("next-auth/jwt"),
      import("@/lib/auth/cookies"),
    ]);
    const cookieName = sessionCookieName();
    const token = await getToken({
      req: { headers: new Headers({ cookie }) } as unknown as Parameters<typeof getToken>[0]["req"],
      secret,
      cookieName,
      salt: cookieName,
    });
    return typeof token?.id === "string" ? token.id : null;
  } catch {
    return null;
  }
}

async function defaultAudit(status: number, headers: HeaderReader): Promise<void> {
  const { auditSecurity } = await import("@/lib/audit/security-events");
  const userId = await actorFromHeaders(headers);
  auditSecurity("access_denied", {
    userId,
    result: "denied",
    request: { headers },
    details: { guard: "route", status },
  });
}

export function deniedResponseAuditEnabled(): boolean {
  return process.env.LOG_DENIED_RESPONSES?.trim().toLowerCase() !== "false";
}

/** Installe l'enveloppe (idempotent). Rend `false` si elle est désactivée ou déjà posée. */
export function installDeniedResponseAudit(deps?: Partial<DeniedResponseDeps>): boolean {
  if (!deniedResponseAuditEnabled()) return false;
  const target = Response as unknown as Record<symbol, unknown> & { json: typeof Response.json };
  if (target[INSTALLED]) return false;
  const readHeaders = deps?.readHeaders ?? defaultReadHeaders;
  const audit = deps?.audit ?? defaultAudit;
  const original = Response.json.bind(Response);

  const patched = function patchedJson(data: unknown, init?: ResponseInit): Response {
    const res = original(data, init);
    const status = init?.status;
    if (status === 401 || status === 403) {
      // Hors de portée d'une requête (appel interne), la lecture des en-têtes échoue : rien n'est écrit.
      try {
        void readHeaders().then(
          async (h) => {
            try {
              await audit(status, h);
              counters.audited++;
            } catch (err) {
              noteFailure(`écriture : ${(err as Error).message}`);
            }
          },
          (err) => noteFailure(`en-têtes illisibles : ${(err as Error).message}`),
        );
      } catch {
        // La journalisation ne doit jamais faire échouer la réponse.
      }
    }
    return res;
  } as typeof Response.json;
  try {
    target.json = patched;
  } catch {
    // Objet gelé : détecté ci-dessous.
  }
  if (target.json !== patched) {
    process.stderr.write("[denied-responses] Response.json non modifiable : refus 401/403 non journalisés par l'enveloppe\n");
    return false;
  }
  target[INSTALLED] = true;
  return true;
}
