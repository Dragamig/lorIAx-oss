/**
 * Helper pur de création de document — extrait de `POST /api/v1/documents`
 * pour être réutilisable hors contexte HTTP (action de workflow
 * `create_document`, scripts, seed). La route reste l'unique point d'auth ; ce
 * helper suppose que l'appelant a déjà vérifié les droits sur l'espace.
 *
 * Effets : écrit le markdown + commit git (si `content`), insère la ligne
 * `documents`, journalise l'activité. Retourne la ligne créée.
 */
import { db } from "@/lib/db";
import { documents, spaces } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { writeDocument, deleteDocument } from "@/lib/storage/filesystem";
import { commitFile } from "@/lib/git/repository";
import { seedCollabState, seedCollabStateFromJson } from "@/lib/collab/seed-state";
import { prosemirrorJsonToMarkdown } from "@/lib/collab/prosemirror-markdown";
import { contentJsonToPlainText } from "@/lib/editor/json-to-yjs";
import { logActivity } from "@/lib/activity";
import logger from "@/lib/logger";
import slugify from "slugify";
import { randomUUID } from "crypto";
import { insertWithUniquePath } from "./unique-path";
import { enforceClassificationFloor } from "@/lib/auth/classification";
import type { ClassificationLevel } from "@/types";

/** Levée quand l'espace cible n'existe pas. La route la traduit en 404. */
export class SpaceNotFoundError extends Error {
  constructor(public readonly spaceId: string) {
    super(`Espace introuvable : ${spaceId}`);
    this.name = "SpaceNotFoundError";
  }
}

/**
 * Levée quand `parentId` ne désigne pas un dossier de l'espace cible
 * (inexistant, d'un autre espace ou d'une autre organisation, ou non dossier).
 * Réponse uniforme pour ne pas servir d'oracle d'existence.
 */
export class ParentNotFoundError extends Error {
  constructor(public readonly parentId: string) {
    super("Dossier parent introuvable");
    this.name = "ParentNotFoundError";
  }
}

export interface CreateDocumentInput {
  spaceId: string;
  title: string;
  content?: string;
  /** JSON Tiptap déjà validé (exclusif avec `content`). */
  contentJson?: Record<string, unknown>;
  parentId?: string | null;
  visibility?: "private" | "team" | "public";
  classification?: ClassificationLevel;
  icon?: string | null;
  /** userId créateur (FK documents.created_by). */
  createdBy: string;
  /** Nom/email pour la signature du commit git. */
  authorName: string;
  authorEmail: string;
  /** Trace d'activité (`api` par défaut, `automation` pour un workflow). */
  activitySource?: string;
}

export async function createDocument(input: CreateDocumentInput) {
  const {
    spaceId,
    title,
    contentJson,
    parentId,
    visibility,
    classification,
    icon,
    createdBy,
    authorName,
    authorEmail,
    activitySource = "api",
  } = input;

  const [space] = await db
    .select({
      id: spaces.id,
      gitRepoPath: spaces.gitRepoPath,
      classification: spaces.classification,
    })
    .from(spaces)
    .where(eq(spaces.id, spaceId))
    .limit(1);

  if (!space) throw new SpaceNotFoundError(spaceId);

  if (contentJson && input.content)
    throw new Error("content et contentJson sont exclusifs");
  // Markdown et texte brut sont dérivés du JSON ; le Yjs en reste la source.
  const content = contentJson
    ? prosemirrorJsonToMarkdown(contentJson)
    : input.content;
  const contentText = contentJson
    ? contentJsonToPlainText(contentJson)
    : content || null;

  if (!title || !title.trim()) throw new Error("Title required");

  const slug = slugify(title, { lower: true, strict: true });
  const id = randomUUID();

  if (
    parentId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      parentId,
    )
  )
    throw new Error("Invalid parentId UUID");

  // Le parent doit être un dossier de l'espace cible : l'espace est la seule
  // borne ici (l'appelant a déjà borné l'espace à son organisation). Sans ce
  // contrôle, un automatisme référençait un parent d'un autre tenant.
  if (parentId) {
    const [parent] = await db
      .select({ spaceId: documents.spaceId, isFolder: documents.isFolder })
      .from(documents)
      .where(eq(documents.id, parentId))
      .limit(1);
    if (!parent || parent.spaceId !== spaceId || !parent.isFolder) {
      throw new ParentNotFoundError(parentId);
    }
  }

  // Ordre anti-course : on réserve d'abord la ligne `documents` (unique sur
  // (space_id, file_path), 23505 en cas d'homonyme) et l'état Yjs dans une même
  // transaction ; le fichier git n'est écrit qu'ensuite. Ainsi un perdant de
  // course n'a jamais touché au fichier du gagnant.
  const values = {
    id,
    spaceId,
    parentId: parentId || null,
    title,
    slug,
    visibility: visibility || "team",
    // Plancher de l'espace : un appelant (automatisme compris) ne crée pas un
    // document moins classé que son espace, comme les routes REST.
    classification: enforceClassificationFloor(
      (classification ||
        space.classification ||
        "internal") as ClassificationLevel,
      (space.classification || "internal") as ClassificationLevel,
    ),
    isFolder: false,
    createdBy,
    icon: icon || null,
    contentText: contentText || null,
  };

  // Chemin unique : en cas d'homonyme, repli sur un chemin suffixé par l'id.
  const { row: created, filePath } = await insertWithUniquePath(
    slug,
    id,
    false,
    (candidate) =>
      db.transaction(async (tx) => {
        const [row] = await tx
          .insert(documents)
          .values({ ...values, filePath: candidate })
          .returning();
        // Sans état Yjs, le document s'ouvrirait vide : l'échec annule la ligne.
        if (contentJson) await seedCollabStateFromJson(row.id, contentJson, tx);
        return row;
      }),
  );

  // Écrit le markdown + commit git uniquement si un contenu est fourni.
  if (content || contentJson) {
    try {
      await writeDocument(space.gitRepoPath, filePath, content ?? "");
      await commitFile(
        space.gitRepoPath,
        filePath,
        `Création : ${title}`,
        authorName,
        authorEmail,
      );
    } catch (err) {
      logger.error(
        { error: String(err), documentId: id },
        "Git write failed after row reservation, removing row",
      );
      try {
        await db.delete(documents).where(eq(documents.id, id));
      } catch (delErr) {
        logger.error(
          { error: String(delErr), documentId: id },
          "Failed to remove reserved document row after git failure",
        );
      }
      // Le fichier est le nôtre (la ligne nous appartenait) : le retirer est sûr.
      try {
        await deleteDocument(space.gitRepoPath, filePath);
      } catch (delErr) {
        logger.error(
          { error: String(delErr), documentId: id },
          "Failed to remove git file after git failure",
        );
      }
      throw err;
    }
  }

  // Chemin markdown : l'état Yjs reste un amorçage non bloquant.
  if (!contentJson && content) {
    try {
      await seedCollabState(created.id, content);
    } catch (err) {
      logger.error(
        { error: String(err), documentId: created.id },
        "Failed to seed Yjs state",
      );
    }
  }

  logActivity({
    userId: createdBy,
    action: "create",
    entityType: "document",
    entityId: id,
    metadata: { title, source: activitySource },
  });

  return created;
}
