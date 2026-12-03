import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth/get-user";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const [profile] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      avatarUrl: users.avatarUrl,
      globalRole: users.globalRole,
      themePreferences: users.themePreferences,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);

  return NextResponse.json(profile);
}

// Exception documentée au « corps strict » : `themePreferences` est un objet de
// préférences d'apparence que le front enrichit librement (préréglages personnels,
// effets du terminal). Les clés connues sont typées, les autres sont conservées
// (passthrough) ; l'enveloppe, elle, est stricte et la taille plafonnée (200 Ko).
const themePreferencesSchema = z
  .object({
    mode: z.string().max(32).optional(),
    fontSize: z.string().max(32).optional(),
    accentColor: z.string().max(64).optional(),
    editorFont: z.string().max(64).optional(),
    editorBackground: z.string().max(64).optional(),
    contentWidth: z.string().max(64).optional(),
    avatarMode: z.string().max(64).optional(),
    specialMode: z.string().max(32).optional(),
    customPresets: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
  })
  .passthrough();

const profileSchema = z
  .object({
    name: z.string().max(200).optional(),
    themePreferences: themePreferencesSchema.optional(),
  })
  .strict();

export async function PATCH(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });

  const parsedBody = await parseJson(request, profileSchema, { maxBytes: 200_000 });
  if (!parsedBody.ok) return parsedBody.response;
  const { name, themePreferences } = parsedBody.data;

  const updates: Record<string, unknown> = {};
  if (name && typeof name === "string") updates.name = name.trim();
  if (themePreferences && typeof themePreferences === "object") {
    updates.themePreferences = themePreferences;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "Aucune modification" }, { status: 400 });
  }

  updates.updatedAt = new Date();

  await db.update(users).set(updates).where(eq(users.id, user.id));

  return NextResponse.json({ success: true });
}
