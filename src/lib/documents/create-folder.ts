/**
 * Création d'un dossier (ligne `documents` avec `isFolder: true`).
 * Pas de fichier git ni d'état Yjs : le `filePath` est `slug/`. La route
 * appelante reste l'unique point d'authentification.
 */
import { db } from "@/lib/db";
import { documents, spaces } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { logActivity } from "@/lib/activity";
import slugify from "slugify";
import { randomUUID } from "crypto";
import { enforceClassificationFloor } from "@/lib/auth/classification";
import { SpaceNotFoundError } from "./create-document";
import type { ClassificationLevel } from "@/types";

export interface CreateFolderInput {
  spaceId: string;
  title: string;
  parentId?: string | null;
  visibility?: "private" | "team" | "public";
  classification?: ClassificationLevel;
  icon?: string | null;
  createdBy: string;
  authorName: string;
  authorEmail: string;
  activitySource?: string;
}

export async function createFolder(input: CreateFolderInput) {
  const { spaceId, title, parentId, visibility, classification, icon, createdBy } = input;

  const [space] = await db
    .select({ id: spaces.id, classification: spaces.classification })
    .from(spaces)
    .where(eq(spaces.id, spaceId))
    .limit(1);
  if (!space) throw new SpaceNotFoundError(spaceId);

  if (!title || !title.trim()) throw new Error("Title required");

  const slug = slugify(title, { lower: true, strict: true });
  const id = randomUUID();

  const [created] = await db
    .insert(documents)
    .values({
      id,
      spaceId,
      parentId: parentId || null,
      title,
      slug,
      filePath: `${slug}/`,
      visibility: visibility || "team",
      classification: enforceClassificationFloor(
        (classification || space.classification || "internal") as ClassificationLevel,
        (space.classification || "internal") as ClassificationLevel,
      ),
      isFolder: true,
      createdBy,
      icon: icon || null,
    })
    .returning();

  logActivity({
    userId: createdBy,
    action: "create",
    entityType: "document",
    entityId: id,
    metadata: { title, source: input.activitySource ?? "api", folder: true },
  });

  return created;
}
