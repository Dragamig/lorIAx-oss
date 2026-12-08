/**
 * Chemin de fichier unique pour un document : l'index unique
 * (space_id, file_path) rejette un homonyme (23505). Mécanisme commun à la
 * route REST et au helper `createDocument` : premier essai sur le chemin nu,
 * puis un chemin suffixé par l'identifiant du document (unique par
 * construction). La ligne est insérée AVANT toute écriture de fichier : un
 * perdant de course ne touche jamais au fichier d'un autre document.
 */

export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export function candidateFilePath(
  slug: string,
  id: string,
  attempt: 0 | 1,
  isFolder = false,
): string {
  const name = attempt === 0 ? slug : `${slug || "doc"}-${id.slice(0, 8)}`;
  return isFolder ? `${name}/` : `${name}.md`;
}

/** Exécute `insert(filePath)` sur le chemin nu, puis sur le chemin suffixé. */
export async function insertWithUniquePath<T>(
  slug: string,
  id: string,
  isFolder: boolean,
  insert: (filePath: string) => Promise<T>,
): Promise<{ row: T; filePath: string }> {
  const first = candidateFilePath(slug, id, 0, isFolder);
  try {
    return { row: await insert(first), filePath: first };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
  }
  const second = candidateFilePath(slug, id, 1, isFolder);
  return { row: await insert(second), filePath: second };
}
