const REQUIRED_TABLES = [
  "users",
  "spaces",
  "documents",
  "templates",
  "system_settings",
];

export async function register() {
  const { validateEnv } = await import("@/lib/env");
  validateEnv();

  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installDeniedResponseAudit, deniedResponseAuditEnabled, probeDeniedResponseAudit } = await import(
      "@/lib/log/denied-responses"
    );
    if (deniedResponseAuditEnabled() && (await probeDeniedResponseAudit())) installDeniedResponseAudit();
  }

  if (process.env.NODE_ENV === "development") {
    try {
      const { sql } = await import("drizzle-orm");
      const { db } = await import("@/lib/db");
      const result = await db.execute<{ table_name: string }>(
        sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
      );
      const existing = new Set((result.rows as { table_name: string }[]).map((r) => r.table_name));
      const missing = REQUIRED_TABLES.filter((t) => !existing.has(t));
      if (missing.length > 0) {
        const { default: logger } = await import("@/lib/logger");
        logger.warn(
          { missing },
          "[migrations] Tables manquantes, lancer : npm run db:migrate",
        );
      }
    } catch {
      // Ne pas bloquer le démarrage si la BDD est inaccessible
    }
  }
}

/**
 * Erreurs non gérées d'une requête (ASVS V16.5.3) : une ligne structurée, sans corps ni
 * en-tête sensible, avec l'identifiant de requête. Le message de l'erreur n'est jamais
 * renvoyé au client par ce crochet.
 */
export async function onRequestError(
  err: unknown,
  request: { path: string; method: string; headers: Record<string, string | string[] | undefined> },
  context: { routerKind?: string; routePath?: string; routeType?: string },
) {
  try {
    const { default: logger } = await import("@/lib/logger");
    const { isValidRequestId } = await import("@/lib/log/sanitize");
    const rid = request.headers["x-request-id"];
    const requestId = typeof rid === "string" && isValidRequestId(rid) ? rid : undefined;
    logger.error(
      {
        event: "request_error",
        err,
        method: request.method,
        path: request.path.split("?")[0],
        routePath: context.routePath,
        routeType: context.routeType,
        requestId,
      },
      "[request] erreur non gérée",
    );
  } catch {
    // Jamais d'échec supplémentaire pendant le traitement d'une erreur.
  }
}
