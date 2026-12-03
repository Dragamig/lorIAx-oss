// src/app/api/setup/identity/route.ts
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { systemSettings } from "@/lib/db/schema";
import { guardSetupRoute } from "@/lib/setup/guards";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";

const identitySchema = z
  .object({
    name: z.string().max(255),
    description: z.string().max(5000).nullish(),
    logoUrl: z.string().max(2048).nullish(),
    faviconUrl: z.string().max(2048).nullish(),
  })
  .strict();

export async function POST(request: NextRequest) {
  const blocked = await guardSetupRoute(request);
  if (blocked) return blocked;

  const parsedBody = await parseJson(request, identitySchema);
  if (!parsedBody.ok) return parsedBody.response;
  const { name, description, logoUrl, faviconUrl } = parsedBody.data;

  if (!name.trim()) {
    return NextResponse.json(
      { error: "Le nom de l'organisation est obligatoire" },
      { status: 400 }
    );
  }

  // Validate logoUrl and faviconUrl are valid HTTP(S) URLs
  const isValidUrl = (url: string): boolean => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  };

  if (logoUrl && !isValidUrl(logoUrl)) {
    return NextResponse.json(
      { error: "L'URL du logo doit être une URL HTTP(S) valide" },
      { status: 400 }
    );
  }

  if (faviconUrl && !isValidUrl(faviconUrl)) {
    return NextResponse.json(
      { error: "L'URL du favicon doit être une URL HTTP(S) valide" },
      { status: 400 }
    );
  }

  const now = new Date();
  const entries: Array<{ key: string; value: unknown }> = [
    { key: "org_name", value: name.trim() },
    { key: "org_description", value: description?.trim() || "" },
  ];

  // Only store logo/favicon if provided (avoid SQL null on jsonb NOT NULL column)
  if (logoUrl) entries.push({ key: "org_logo_url", value: logoUrl });
  if (faviconUrl) entries.push({ key: "org_favicon_url", value: faviconUrl });

  for (const entry of entries) {
    await db
      .insert(systemSettings)
      .values({ key: entry.key, value: entry.value, updatedAt: now })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { value: entry.value, updatedAt: now },
      });
  }

  return NextResponse.json({ success: true });
}
