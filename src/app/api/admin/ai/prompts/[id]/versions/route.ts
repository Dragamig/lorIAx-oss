import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { aiPromptVersions } from "@/lib/db/schema-ai";
import { eq, desc, sql } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole, INSTANCE_ADMIN_ONLY_MESSAGE } from "@/lib/auth/rbac";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";

const versionVariableSchema = z
  .object({ name: z.string().max(100), description: z.string().max(2000).optional() })
  .strict();
const createVersionSchema = z
  .object({
    systemPrompt: z.string().min(1).max(200_000),
    userPromptTemplate: z.string().max(200_000).nullish(),
    variables: z.array(versionVariableSchema).max(100).nullish(),
    changeNote: z.string().min(1).max(2000),
    isActive: z.boolean().optional(),
    trafficPercentage: z.number().int().min(0).max(100).optional(),
  })
  .strict();
const patchVersionSchema = z
  .object({
    versionId: z.string().uuid(),
    isActive: z.boolean().optional(),
    trafficPercentage: z.number().int().min(0).max(100).optional(),
  })
  .strict();

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "admin")) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }

  const { id } = await params;

  const versions = await db
    .select()
    .from(aiPromptVersions)
    .where(eq(aiPromptVersions.promptId, id))
    .orderBy(desc(aiPromptVersions.versionNumber));

  return NextResponse.json(versions);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }

  const { id } = await params;
  const parsedBody = await parseJson(request, createVersionSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const {
    systemPrompt,
    userPromptTemplate,
    variables,
    changeNote,
    isActive,
    trafficPercentage,
  } = parsedBody.data;

  if (!systemPrompt || !changeNote) {
    return NextResponse.json(
      { error: "systemPrompt et changeNote sont obligatoires" },
      { status: 400 }
    );
  }

  // Auto-increment version number
  const [maxVersion] = await db
    .select({
      maxNum: sql<number>`coalesce(max(${aiPromptVersions.versionNumber}), 0)::int`,
    })
    .from(aiPromptVersions)
    .where(eq(aiPromptVersions.promptId, id));

  const nextVersion = (maxVersion?.maxNum ?? 0) + 1;

  const [version] = await db
    .insert(aiPromptVersions)
    .values({
      promptId: id,
      versionNumber: nextVersion,
      systemPrompt,
      userPromptTemplate: userPromptTemplate || null,
      variables: variables || [],
      isActive: isActive ?? false,
      trafficPercentage: trafficPercentage ?? 100,
      changeNote,
      createdBy: user.id,
    })
    .returning();

  return NextResponse.json(version, { status: 201 });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }

  await params; // consume params
  const parsedPatch = await parseJson(request, patchVersionSchema);
  if (!parsedPatch.ok) return parsedPatch.response;
  const { versionId, isActive, trafficPercentage } = parsedPatch.data;

  if (!versionId) {
    return NextResponse.json({ error: "versionId requis" }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (isActive !== undefined) updates.isActive = isActive;
  if (trafficPercentage !== undefined) updates.trafficPercentage = trafficPercentage;

  await db
    .update(aiPromptVersions)
    .set(updates)
    .where(eq(aiPromptVersions.id, versionId));

  return NextResponse.json({ success: true });
}
