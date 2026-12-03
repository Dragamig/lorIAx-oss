import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
// src/app/api/setup/permissions/route.ts
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { spacePermissions } from "@/lib/db/schema";
import { guardSetupRoute } from "@/lib/setup/guards";

const permissionsSchema = z
  .object({
    permissions: z
      .array(
        z
          .object({
            spaceId: z.string().uuid(),
            userId: z.string().uuid(),
            level: z.enum(["viewer", "editor", "admin"]),
          })
          .strict(),
      )
      .min(1)
      .max(5000),
  })
  .strict();

export async function POST(request: NextRequest) {
  const blocked = await guardSetupRoute(request);
  if (blocked) return blocked;

  const parsed = await parseJson(request, permissionsSchema);
  if (!parsed.ok) return parsed.response;
  const { permissions } = parsed.data;

  await db.insert(spacePermissions).values(
    permissions.map((p) => ({
      spaceId: p.spaceId,
      userId: p.userId,
      teamId: null,
      level: p.level,
    }))
  );

  return NextResponse.json({ success: true });
}
