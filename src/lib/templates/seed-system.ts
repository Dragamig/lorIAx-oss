/**
 * Pose ou met à jour un modèle système (R5, I1) : sans organisation, visible de
 * toutes, lecture seule. La recherche se fait sur (name, is_system = true) : un
 * modèle d'organisation homonyme n'est jamais lu ni écrasé.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { templates } from "@/lib/db/schema";

export interface SystemTemplateInput {
  name: string;
  description: string;
  icon: string;
  category: string;
  content: unknown;
}

export async function upsertSystemTemplate(
  t: SystemTemplateInput,
  createdBy: string
): Promise<"created" | "updated"> {
  const systemByName = and(eq(templates.name, t.name), eq(templates.isSystem, true));
  const existing = await db.select({ id: templates.id }).from(templates).where(systemByName).limit(1);

  if (existing.length > 0) {
    await db
      .update(templates)
      .set({ description: t.description, icon: t.icon, content: t.content })
      .where(systemByName);
    return "updated";
  }

  await db.insert(templates).values({
    name: t.name,
    description: t.description,
    icon: t.icon,
    category: t.category,
    content: t.content,
    createdBy,
    organizationId: null,
    isGlobal: true,
    isSystem: true,
  });
  return "created";
}
