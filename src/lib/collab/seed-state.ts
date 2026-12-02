import { db } from "@/lib/db";
import { documentCollabStates } from "@/lib/db/schema";
import { contentJsonToYjsState } from "@/lib/editor/json-to-yjs";
import { templateContentToYjsState } from "@/lib/editor/template-to-yjs";
import logger from "@/lib/logger";

const log = logger.child({ module: "collab-seed" });

/**
 * Persist an initial Yjs state derived from markdown so the collaborative
 * editor opens the document with its content. Without it, the Hocuspocus
 * `fetch` hook returns an empty document and the markdown sync loop later
 * overwrites the file. No-op if a state already exists.
 */
export async function seedCollabState(
  documentId: string,
  markdown: string
): Promise<void> {
  const state = templateContentToYjsState({ markdown });
  if (!state) {
    log.warn({ documentId }, "Empty Yjs state, nothing seeded");
    return;
  }
  await db
    .insert(documentCollabStates)
    .values({
      documentId,
      yjsState: Buffer.from(state).toString("base64"),
      updatedAt: new Date(),
    })
    .onConflictDoNothing();
}

/**
 * Sème l'état Yjs depuis un JSON Tiptap validé. Contrairement au chemin
 * markdown, lève en cas d'échec : l'appelant annule la création, sinon le
 * document s'ouvrirait vide et le markdown écraserait le contenu.
 */
export async function seedCollabStateFromJson(
  documentId: string,
  json: Record<string, unknown>,
  executor: Pick<typeof db, "insert"> = db,
): Promise<void> {
  const state = contentJsonToYjsState(json);
  await executor
    .insert(documentCollabStates)
    .values({
      documentId,
      yjsState: Buffer.from(state).toString("base64"),
      updatedAt: new Date(),
    })
    .onConflictDoNothing();
}
