import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole } from "@/lib/auth/rbac";
import { auditLog } from "@/lib/audit/log";
import { getClientIp } from "@/lib/rate-limit";
import { getRequestOrgId } from "@/lib/org/get-request-org";
import {
  getHistoryRetention,
  saveHistoryRetention,
} from "@/lib/ai/cinder/history/retention-settings";
import {
  HISTORY_RETENTION_MAX,
  HISTORY_RETENTION_MIN,
} from "@/lib/ai/cinder/history/retention-settings-shared";

/**
 * Délai de conservation de l'historique des conversations de l'assistant, par organisation.
 * L'organisation vient uniquement de la session et du sous-domaine : le corps n'en porte
 * jamais (schéma strict). Aucune conversation n'est lue ni exposée ici.
 */
const bodySchema = z
  .object({
    retentionDays: z.number().int().min(HISTORY_RETENTION_MIN).max(HISTORY_RETENTION_MAX),
  })
  .strict();

type Scope = { orgId: string; userId: string; error?: undefined } | { error: NextResponse };

async function resolveScope(): Promise<Scope> {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "admin")) {
    return { error: NextResponse.json({ error: "Non autorisé" }, { status: 403 }) };
  }
  const orgId = await getRequestOrgId(user);
  if (!orgId) {
    return { error: NextResponse.json({ error: "Organisation introuvable" }, { status: 404 }) };
  }
  return { orgId, userId: user.id };
}

export async function GET() {
  const scope = await resolveScope();
  if (scope.error) return scope.error;
  return NextResponse.json(await getHistoryRetention(scope.orgId));
}

export async function PUT(request: NextRequest) {
  const scope = await resolveScope();
  if (scope.error) return scope.error;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Corps invalide" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Corps invalide" }, { status: 400 });
  }

  await saveHistoryRetention(scope.orgId, parsed.data);
  auditLog(
    "settings.update",
    scope.userId,
    { keys: ["ai_history"], organizationId: scope.orgId, settings: parsed.data },
    getClientIp(request),
  );
  return NextResponse.json({ success: true, settings: parsed.data });
}
