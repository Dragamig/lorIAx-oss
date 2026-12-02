import { sanitizeFilename } from "../sanitize-filename";
import { FOLDER_NAME_MAX } from "../folder-limits";
import type { ZipPlanEntry } from "./inspect-zip";
import { ZIP_MAX_DEPTH, ZIP_MAX_FOLDERS } from "./limits";

export type FolderPlan =
  | { ok: true; folders: string[][]; flattenedDepth: number; entries: ZipPlanEntry[]; rootName?: string }
  | { ok: false; reason: "too_many_folders"; folders: number };

/** `base (2).ext` : suffixe (n > 1) avant la dernière extension, radical tronqué pour tenir dans `max`. */
function withSuffix(name: string, n: number, max: number): string {
  const suffix = n > 1 ? ` (${n})` : "";
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot) : "";
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const room = max - suffix.length - ext.length;
  if (room < 1) return `${name.slice(0, Math.max(1, max - suffix.length))}${suffix}`;
  return `${stem.slice(0, room)}${suffix}${ext}`;
}

/** Attribue un nom unique (insensible à la casse), d'au plus `max` caractères. */
function uniqueName(name: string, taken: Set<string>, max: number): string {
  let candidate = withSuffix(name, 1, max);
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = withSuffix(name, n, max);
  taken.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Arborescence d'extraction : noms de dossiers assainis et dédoublonnés par parent,
 * profondeur plafonnée (les fichiers plus profonds remontent au niveau ZIP_MAX_DEPTH),
 * noms de fichiers dédoublonnés par dossier, plafond du nombre de dossiers.
 */
export function planFolders(rawInput: ZipPlanEntry[]): FolderPlan {
  // Dossier racine unique commun à toutes les entrées (« dossier compressé ») : ce niveau est retiré.
  const first = rawInput[0]?.dirPath[0];
  const singleRoot = first !== undefined && rawInput.every((e) => e.dirPath[0] === first);
  const input = singleRoot ? rawInput.map((e) => ({ ...e, dirPath: e.dirPath.slice(1) })) : rawInput;
  const rootName = singleRoot ? sanitizeFilename(first).slice(0, FOLDER_NAME_MAX) : undefined;
  // Dossiers : clé = chemin d'origine (exact), valeur = nom résolu.
  const resolved = new Map<string, string[]>();
  const takenDirs = new Map<string, Set<string>>(); // clé = chemin résolu du parent
  const folders: string[][] = [];
  let maxOverflow = 0;

  const resolveDir = (origin: string[]): string[] => {
    const capped = origin.slice(0, ZIP_MAX_DEPTH);
    let parent: string[] = [];
    for (let i = 0; i < capped.length; i++) {
      const key = JSON.stringify(capped.slice(0, i + 1));
      let path = resolved.get(key);
      if (!path) {
        const pKey = JSON.stringify(parent);
        const taken = takenDirs.get(pKey) ?? new Set<string>();
        takenDirs.set(pKey, taken);
        const base = sanitizeFilename(capped[i]).slice(0, FOLDER_NAME_MAX);
        const name = uniqueName(base, taken, FOLDER_NAME_MAX);
        path = [...parent, name];
        resolved.set(key, path);
        folders.push(path);
      }
      parent = path;
    }
    return parent;
  };

  const takenFiles = new Map<string, Set<string>>();
  const entries = input.map((e) => {
    maxOverflow = Math.max(maxOverflow, e.dirPath.length - ZIP_MAX_DEPTH);
    const dirPath = resolveDir(e.dirPath);
    const dKey = JSON.stringify(dirPath);
    const taken = takenFiles.get(dKey) ?? new Set<string>();
    takenFiles.set(dKey, taken);
    const name = uniqueName(sanitizeFilename(e.name), taken, 255);
    return { ...e, name, dirPath };
  });

  if (folders.length > ZIP_MAX_FOLDERS) {
    return { ok: false, reason: "too_many_folders", folders: folders.length };
  }
  return { ok: true, folders, flattenedDepth: Math.max(0, maxOverflow), entries, ...(rootName ? { rootName } : {}) };
}
