import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { spaces, documents } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth/get-user";
import { checkSpaceReadAccess, getSpacePermission } from "@/lib/auth/check-access";
import { logActivity } from "@/lib/activity";
import { getSpaceBySlugForRequest } from "@/lib/org/scoped-space";
import { spaceColumns, projectSpace } from "@/lib/db/projections";
import { z } from "zod";

// Space management (settings, deletion, members): admin permission from the
// single calculation getSpacePermission, which reads team grants and bounds
// the global admin role to organisations the user really belongs to.
async function canManageSpace(userId: string, spaceId: string): Promise<boolean> {
  return (await getSpacePermission(userId, spaceId)) === "admin";
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const { slug } = await params;
  const space = await getSpaceBySlugForRequest(slug, user);

  if (!space) {
    return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
  }

  // Permission d'espace requise (fail-closed, 404 pour ne pas révéler l'existence)
  if (!(await checkSpaceReadAccess(user, space.id))) {
    return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
  }

  // Projection nommée : pas de gitRepoPath, ownerUserId, ownerTeamId, organizationId, isDemo
  return NextResponse.json(projectSpace(space));
}

const updateSpaceSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  icon: z.string().max(50).optional(),
  classification: z.enum(["public", "internal", "confidential", "secret"]).optional(),
  appearancePreset: z.record(z.string(), z.unknown()).nullable().optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const { slug } = await params;
  const space = await getSpaceBySlugForRequest(slug, user);

  if (!space) {
    return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
  }

  const canManage = await canManageSpace(user.id, space.id);
  if (!canManage) {
    return NextResponse.json({ error: "Permission refusée" }, { status: 403 });
  }

  const body = await request.json();
  const parsed = updateSpaceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.description !== undefined) updates.description = parsed.data.description;
  if (parsed.data.icon !== undefined) updates.icon = parsed.data.icon;
  if (parsed.data.classification !== undefined) updates.classification = parsed.data.classification;
  if (parsed.data.appearancePreset !== undefined) updates.appearancePreset = parsed.data.appearancePreset;

  const [updated] = await db
    .update(spaces)
    .set(updates)
    .where(eq(spaces.id, space.id))
    .returning(spaceColumns);

  logActivity({
    userId: user.id,
    action: "update",
    entityType: "space",
    entityId: space.id,
    metadata: { name: updated.name },
  });

  return NextResponse.json(projectSpace(updated));
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const { slug } = await params;
  const space = await getSpaceBySlugForRequest(slug, user);

  if (!space) {
    return NextResponse.json({ error: "Espace introuvable" }, { status: 404 });
  }

  const canManage = await canManageSpace(user.id, space.id);
  if (!canManage) {
    return NextResponse.json({ error: "Permission refusée" }, { status: 403 });
  }

  // Supprimer les documents liés (cascade en BDD), puis l'espace
  await db.delete(documents).where(eq(documents.spaceId, space.id));
  await db.delete(spaces).where(eq(spaces.id, space.id));

  logActivity({
    userId: user.id,
    action: "delete",
    entityType: "space",
    entityId: space.id,
    metadata: { name: space.name },
  });

  return NextResponse.json({ success: true });
}
