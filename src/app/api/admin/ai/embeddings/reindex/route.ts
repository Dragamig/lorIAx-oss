import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole, INSTANCE_ADMIN_ONLY_MESSAGE } from "@/lib/auth/rbac";
import {
  getReindexStatus,
  getCurrentEmbeddingIndex,
  runEmbeddingReindex,
} from "@/lib/ai/embedding-reindex";

// Instance-wide operation (shared embedding index, schema change): super_admin.
async function requireAdmin() {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return null;
  }
  return user;
}

/** Statut courant de la ré-indexation (polling UI). */
export async function GET() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }
  const [status, current] = await Promise.all([
    getReindexStatus(),
    getCurrentEmbeddingIndex(),
  ]);
  return NextResponse.json({ ...status, current });
}

/**
 * Lance une ré-indexation complète (migration des colonnes vectorielles si la
 * dimension change + ré-indexation KB + documents). Job en arrière-plan
 * (fire-and-forget) ; renvoie immédiatement. Anti-double-lancement.
 */
export async function POST() {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }

  const status = await getReindexStatus();
  if (status.running) {
    return NextResponse.json({ running: true });
  }

  // Fire-and-forget : runEmbeddingReindex ne lève jamais (erreurs → statut).
  void runEmbeddingReindex();

  return NextResponse.json({ started: true });
}
