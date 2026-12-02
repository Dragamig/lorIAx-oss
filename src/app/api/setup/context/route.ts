// src/app/api/setup/context/route.ts
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { systemSettings } from "@/lib/db/schema";
import { guardSetupRoute } from "@/lib/setup/guards";
import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";

const contextSchema = z
  .object({
    website: z.string().max(2048).optional(),
    sector: z.string().max(500).optional(),
    presentation: z.string().max(10000).optional(),
    values: z.string().max(10000).optional(),
  })
  .strict();

export async function POST(request: NextRequest) {
  const blocked = await guardSetupRoute(request);
  if (blocked) return blocked;

  const parsedBody = await parseJson(request, contextSchema);
  if (!parsedBody.ok) return parsedBody.response;
  const { website, sector, presentation, values } = parsedBody.data;

  const contextData = {
    website: website?.trim() || "",
    sector: sector?.trim() || "",
    presentation: presentation?.trim() || "",
    values: values?.trim() || "",
  };

  const now = new Date();
  await db
    .insert(systemSettings)
    .values({ key: "org_context", value: contextData, updatedAt: now })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { value: contextData, updatedAt: now },
    });

  return NextResponse.json({ success: true });
}
