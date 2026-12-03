import { parseJson } from "@/lib/api/parse-json";
import { z } from "zod";
// src/app/api/setup/spaces/route.ts
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { spaces } from "@/lib/db/schema";
import { initRepository } from "@/lib/git/repository";
import { guardSetupRoute } from "@/lib/setup/guards";
import { getDefaultOrgId } from "@/lib/org/get-org-id";

const spacesSchema = z
  .object({
    spaces: z
      .array(
        z
          .object({
            name: z.string().max(200),
            description: z.string().max(2000).optional(),
            classification: z.enum(["public", "internal", "confidential", "secret"]).optional(),
            icon: z.string().max(64).nullish(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();

export async function POST(request: NextRequest) {
  const blocked = await guardSetupRoute(request);
  if (blocked) return blocked;

  const parsed = await parseJson(request, spacesSchema);
  if (!parsed.ok) return parsed.response;
  const { spaces: spaceInputs } = parsed.data;

  const orgId = await getDefaultOrgId();
  const createdIds: string[] = [];

  for (const input of spaceInputs) {
    if (!input.name?.trim()) {
      return NextResponse.json(
        { error: "Le nom de chaque espace est obligatoire" },
        { status: 400 }
      );
    }

    const slug =
      input.name
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") +
      "-" +
      Date.now();

    const gitRepoPath = `spaces/${slug}`;

    const [created] = await db
      .insert(spaces)
      .values({
        name: input.name.trim(),
        slug,
        description: input.description?.trim() || null,
        classification: input.classification ?? "internal",
        icon: input.icon ?? null,
        type: "organization",
        gitRepoPath,
        organizationId: orgId,
      })
      .returning({ id: spaces.id });

    await initRepository(gitRepoPath);

    createdIds.push(created.id);
  }

  return NextResponse.json({ success: true, ids: createdIds });
}
