/**
 * Classification des sources de contenu IA hors documents (ASVS V14.2.3, R6).
 *
 * Une base de données n'a pas de classification propre : elle hérite de celle
 * de son espace. Ce module résout ce niveau et le confronte au plafond du
 * fournisseur (même politique que le résumé et le RAG : `classification-policy`).
 * Toute source introuvable vaut « secret » (fail-closed).
 */
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { documents, spaces, userDatabases, voiceNotes } from "@/lib/db/schema";
import type { ClassificationLevel } from "@/lib/auth/classification";
import { isClassificationAllowed, type ProviderLocality } from "@/lib/ai/classification-policy";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Uuid valides seulement (un autre identifiant ferait échouer la requête) : les autres valent « secret ». */
function validIds(ids: string[]): string[] {
  return [...new Set(ids.filter((id) => typeof id === "string" && UUID_RE.test(id)))];
}

/** Classification (héritée de l'espace) de chaque base ; une base inconnue vaut « secret ». */
export async function databaseClassifications(
  databaseIds: string[],
): Promise<Map<string, ClassificationLevel>> {
  const ids = validIds(databaseIds);
  const out = new Map<string, ClassificationLevel>();
  for (const id of databaseIds) out.set(id, "secret");
  if (ids.length === 0) return out;
  const rows = await db
    .select({ id: userDatabases.id, classification: spaces.classification })
    .from(userDatabases)
    .innerJoin(spaces, eq(spaces.id, userDatabases.spaceId))
    .where(inArray(userDatabases.id, ids));
  for (const r of rows) out.set(r.id, r.classification);
  return out;
}

/** La base peut-elle être lue par un fournisseur de cette nature ? */
export async function isDatabaseAllowedForLocality(
  databaseId: string,
  locality: ProviderLocality,
): Promise<boolean> {
  const levels = await databaseClassifications([databaseId]);
  return isClassificationAllowed(levels.get(databaseId) ?? "secret", locality);
}

/** Classification de chaque espace ; un espace inconnu vaut « secret ». */
export async function spaceClassifications(
  spaceIds: string[],
): Promise<Map<string, ClassificationLevel>> {
  const ids = validIds(spaceIds);
  const out = new Map<string, ClassificationLevel>();
  for (const id of spaceIds) out.set(id, "secret");
  if (ids.length === 0) return out;
  const rows = await db
    .select({ id: spaces.id, classification: spaces.classification })
    .from(spaces)
    .where(inArray(spaces.id, ids));
  for (const r of rows) out.set(r.id, r.classification);
  return out;
}

/** Classification de chaque document ; un document inconnu vaut « secret ». */
export async function documentClassifications(
  documentIds: string[],
): Promise<Map<string, ClassificationLevel>> {
  const ids = validIds(documentIds);
  const out = new Map<string, ClassificationLevel>();
  for (const id of documentIds) out.set(id, "secret");
  if (ids.length === 0) return out;
  const rows = await db
    .select({ id: documents.id, classification: documents.classification })
    .from(documents)
    .where(inArray(documents.id, ids));
  for (const r of rows) out.set(r.id, r.classification);
  return out;
}

/**
 * Un média hors espace (téléversement personnel) n'a pas de classification
 * héritable : il prend le niveau par défaut d'un document. Un média dans un
 * espace hérite de la classification de cet espace.
 */
export const PERSONAL_MEDIA_CLASSIFICATION: ClassificationLevel = "internal";

/**
 * Classifications portées par une note vocale : celle de son document et celle
 * de l'espace du document (la plus haute des deux gouverne). Note, document ou
 * espace introuvable : « secret ».
 */
export async function voiceNoteClassifications(noteId: string): Promise<ClassificationLevel[]> {
  if (!validIds([noteId]).length) return ["secret"];
  const [row] = await db
    .select({ doc: documents.classification, space: spaces.classification })
    .from(voiceNotes)
    .innerJoin(documents, eq(documents.id, voiceNotes.documentId))
    .innerJoin(spaces, eq(spaces.id, documents.spaceId))
    .where(eq(voiceNotes.id, noteId))
    .limit(1);
  return row ? [row.doc, row.space] : ["secret"];
}

/** La note vocale peut-elle être lue par un fournisseur de cette nature ? */
export async function isVoiceNoteAllowedForLocality(
  noteId: string,
  locality: ProviderLocality,
): Promise<boolean> {
  const levels = await voiceNoteClassifications(noteId);
  return levels.every((l) => isClassificationAllowed(l, locality));
}
