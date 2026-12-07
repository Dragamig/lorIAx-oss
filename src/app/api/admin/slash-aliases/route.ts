import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { systemSettings } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth/get-user";
import { hasGlobalRole, INSTANCE_ADMIN_ONLY_MESSAGE } from "@/lib/auth/rbac";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";

const aliasesSchema = z.record(z.string().max(100), z.array(z.string().max(100)).max(100));

const SETTING_KEY = "slash_command_aliases";

export async function GET() {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "admin"))
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });

  const row = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, SETTING_KEY))
    .then((rows) => rows[0] ?? null);

  return NextResponse.json((row?.value as Record<string, string[]>) ?? {});
}

export async function PUT(req: NextRequest) {
  const user = await getSessionUser();
  if (!user || !hasGlobalRole(user.globalRole, "super_admin"))
    return NextResponse.json({ error: INSTANCE_ADMIN_ONLY_MESSAGE }, { status: 403 });

  const parsed = await parseJson(req, aliasesSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  await db
    .insert(systemSettings)
    .values({ key: SETTING_KEY, value: body })
    .onConflictDoUpdate({ target: systemSettings.key, set: { value: body, updatedAt: new Date() } });

  return NextResponse.json(body);
}
