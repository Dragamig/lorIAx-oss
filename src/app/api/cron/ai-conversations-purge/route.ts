import { NextResponse } from "next/server";
import { isValidInternalBearer } from "@/lib/security/secure-compare";
import { purgeExpiredConversations, safeErr } from "@/lib/ai/cinder/history/purge";
import logger from "@/lib/logger";

/**
 * POST /api/cron/ai-conversations-purge
 * Purge des conversations Cinder au-delà du délai de conservation de chaque organisation.
 * Protégé par CRON_SECRET. Ne journalise et ne renvoie que des comptes.
 */
export async function POST(request: Request) {
  // Fail-closed : sans CRON_SECRET configuré, la route refuse tout appel.
  if (!isValidInternalBearer(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await purgeExpiredConversations();
    if (result.failedOrganizations > 0 && result.organizations === 0) {
      logger.error({ failedOrganizations: result.failedOrganizations }, "Purge des conversations Cinder échouée (cron)");
      return NextResponse.json({ error: "Purge échouée" }, { status: 500 });
    }
    return NextResponse.json(result);
  } catch (error) {
    logger.error(safeErr(error), "Erreur purge des conversations Cinder (cron)");
    return NextResponse.json({ error: "Purge échouée" }, { status: 500 });
  }
}
