import { documents, spaces } from "@/lib/db/schema";

/**
 * Colonnes de métadonnées d'un document exposables dans une réponse d'API.
 *
 * `contentText` en est volontairement absent : c'est la seule colonne dont la lecture
 * dépend de la classification du document. Un `.returning()` nu la renverrait à un
 * utilisateur autorisé à écrire mais pas à lire, ce qui contourne
 * `checkDocumentViewAccess`. Toute route qui doit renvoyer le contenu l'ajoute
 * explicitement, après un contrôle de lecture.
 */
export const documentMetadataColumns = {
  id: documents.id,
  spaceId: documents.spaceId,
  parentId: documents.parentId,
  title: documents.title,
  slug: documents.slug,
  filePath: documents.filePath,
  visibility: documents.visibility,
  classification: documents.classification,
  isFolder: documents.isFolder,
  templateId: documents.templateId,
  createdBy: documents.createdBy,
  lockedBy: documents.lockedBy,
  lockedAt: documents.lockedAt,
  icon: documents.icon,
  position: documents.position,
  properties: documents.properties,
  createdAt: documents.createdAt,
  updatedAt: documents.updatedAt,
} as const;

/** Retire d'une ligne les clés qui ne figurent pas dans la projection (défense en profondeur). */
function pickKeys<T extends Record<string, unknown>>(row: Record<string, unknown>, columns: T) {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(columns)) if (key in row) out[key] = row[key];
  return out;
}

/** Projection nommée d'un document pour les réponses d'API : métadonnées seules, sans `contentText`. */
export function projectDocument(row: Record<string, unknown>) {
  return pickKeys(row, documentMetadataColumns) as {
    [K in keyof typeof documentMetadataColumns]: (typeof documents.$inferSelect)[K];
  };
}

/**
 * Colonnes d'un espace exposables dans une réponse d'API (V8.2.3).
 *
 * Absents : `gitRepoPath` (chemin serveur), `ownerUserId`, `organizationId`, `isDemo`
 * et `ownerTeamId`, qu'aucune fiche d'espace n'utilise côté client. La liste d'espaces
 * ajoute `ownerTeamId` elle-même (lu par l'onglet équipes de l'administration).
 */
export const spaceColumns = {
  id: spaces.id,
  name: spaces.name,
  slug: spaces.slug,
  type: spaces.type,
  description: spaces.description,
  icon: spaces.icon,
  classification: spaces.classification,
  appearancePreset: spaces.appearancePreset,
  createdAt: spaces.createdAt,
  updatedAt: spaces.updatedAt,
} as const;

/** Projection nommée d'un espace pour les réponses d'API, appliquée aux lignes brutes. */
export function projectSpace(row: Record<string, unknown>) {
  return pickKeys(row, spaceColumns) as {
    [K in keyof typeof spaceColumns]: (typeof spaces.$inferSelect)[K];
  };
}
