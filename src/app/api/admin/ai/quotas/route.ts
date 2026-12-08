import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole, INSTANCE_ADMIN_ONLY_MESSAGE } from "@/lib/auth/rbac";
import { db } from "@/lib/db";
import { aiQuotas } from "@/lib/db/schema-ai";
import { eq } from "drizzle-orm";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";

import logger from "@/lib/logger";
const quotaNumber = z.number().int().min(0).nullish();
const createQuotaSchema = z
  .object({
    scope: z.enum(["org", "team", "user"]),
    scopeId: z.string().uuid().nullish(),
    period: z.enum(["daily", "monthly"]).nullish(),
    maxTokens: quotaNumber,
    maxRequests: quotaNumber,
  })
  .strict();
const patchQuotaSchema = z
  .object({
    id: z.string().uuid(),
    maxTokens: quotaNumber,
    maxRequests: quotaNumber,
    period: z.enum(["daily", "monthly"]).optional(),
  })
  .strict();
const deleteQuotaSchema = z.object({ id: z.string().uuid() }).strict();

export async function GET() {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }

  try {
    const quotas = await db.select().from(aiQuotas).orderBy(aiQuotas.scope);
    return NextResponse.json(quotas);
  } catch (error) {
    logger.error({ err: error }, "Quotas GET error:");
    return NextResponse.json(
      { error: "Erreur lors de la récupération des quotas" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }

  try {
    const parsed = await parseJson(request, createQuotaSchema);
    if (!parsed.ok) return parsed.response;
    const { scope, scopeId, period, maxTokens, maxRequests } = parsed.data;

    if (!scope || !["org", "team", "user"].includes(scope)) {
      return NextResponse.json({ error: "Scope invalide" }, { status: 400 });
    }

    if (scope !== "org" && !scopeId) {
      return NextResponse.json(
        { error: "scopeId requis pour les quotas team/user" },
        { status: 400 }
      );
    }

    const [quota] = await db
      .insert(aiQuotas)
      .values({
        scope,
        scopeId: scope === "org" ? null : scopeId,
        period: period || "monthly",
        maxTokens: maxTokens ?? null,
        maxRequests: maxRequests ?? null,
      })
      .returning({
        id: aiQuotas.id,
        scope: aiQuotas.scope,
        scopeId: aiQuotas.scopeId,
        period: aiQuotas.period,
        maxTokens: aiQuotas.maxTokens,
        maxRequests: aiQuotas.maxRequests,
        createdAt: aiQuotas.createdAt,
        updatedAt: aiQuotas.updatedAt,
      });

    return NextResponse.json(quota, { status: 201 });
  } catch (error) {
    logger.error({ err: error }, "Quotas POST error:");
    return NextResponse.json(
      { error: "Erreur lors de la création du quota" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }

  try {
    const parsed = await parseJson(request, patchQuotaSchema);
    if (!parsed.ok) return parsed.response;
    const { id, maxTokens, maxRequests, period } = parsed.data;

    if (!id) {
      return NextResponse.json({ error: "ID requis" }, { status: 400 });
    }

    const updates: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if (maxTokens !== undefined) updates.maxTokens = maxTokens;
    if (maxRequests !== undefined) updates.maxRequests = maxRequests;
    if (period !== undefined) updates.period = period;

    const [updated] = await db
      .update(aiQuotas)
      .set(updates)
      .where(eq(aiQuotas.id, id))
      .returning({
        id: aiQuotas.id,
        scope: aiQuotas.scope,
        scopeId: aiQuotas.scopeId,
        period: aiQuotas.period,
        maxTokens: aiQuotas.maxTokens,
        maxRequests: aiQuotas.maxRequests,
        createdAt: aiQuotas.createdAt,
        updatedAt: aiQuotas.updatedAt,
      });

    if (!updated) {
      return NextResponse.json({ error: "Quota introuvable" }, { status: 404 });
    }

    return NextResponse.json(updated);
  } catch (error) {
    logger.error({ err: error }, "Quotas PATCH error:");
    return NextResponse.json(
      { error: "Erreur lors de la mise à jour du quota" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "super_admin")) {
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });
  }

  try {
    const parsed = await parseJson(request, deleteQuotaSchema);
    if (!parsed.ok) return parsed.response;
    const { id } = parsed.data;

    if (!id) {
      return NextResponse.json({ error: "ID requis" }, { status: 400 });
    }

    const [deleted] = await db
      .delete(aiQuotas)
      .where(eq(aiQuotas.id, id))
      .returning({
        id: aiQuotas.id,
        scope: aiQuotas.scope,
        scopeId: aiQuotas.scopeId,
        period: aiQuotas.period,
        maxTokens: aiQuotas.maxTokens,
        maxRequests: aiQuotas.maxRequests,
        createdAt: aiQuotas.createdAt,
        updatedAt: aiQuotas.updatedAt,
      });

    if (!deleted) {
      return NextResponse.json({ error: "Quota introuvable" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error({ err: error }, "Quotas DELETE error:");
    return NextResponse.json(
      { error: "Erreur lors de la suppression du quota" },
      { status: 500 }
    );
  }
}
