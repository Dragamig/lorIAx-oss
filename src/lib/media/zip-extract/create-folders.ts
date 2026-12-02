export type FolderCreateKind = "forbidden" | "conflict" | "network" | "server";

export class FolderCreateError extends Error {
  kind: FolderCreateKind;
  constructor(kind: FolderCreateKind) {
    super(`folder creation failed: ${kind}`);
    this.name = "FolderCreateError";
    this.kind = kind;
  }
}

export type FolderTreeState = { rootId: string; rootName: string; byPath: Map<string, string> };

type Deps = {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** Appelé après chaque dossier créé : permet de reprendre l'arbre en cas d'échec. */
  onProgress?: (state: FolderTreeState) => void;
  /** Arbre partiel d'une tentative précédente : la racine n'est pas recréée. */
  resume?: FolderTreeState;
};
type Folder = { id: string; name: string; parentId: string | null };

const ROOT_RETRIES = 50;

function abortError(): Error {
  const e = new Error("aborted");
  e.name = "AbortError";
  return e;
}

/**
 * Crée l'arborescence d'un zip via POST /api/media/folders, séquentiellement, parent d'abord.
 * `folders` : chemins relatifs à la racine, parents avant enfants (ordre de planFolders).
 * `byPath` : clé = segments joints par "/" ("" = racine) vers l'identifiant du dossier.
 */
export async function createFolderTree(
  base: { parentId: string | null; rootName: string },
  folders: string[][],
  deps: Deps = {},
): Promise<FolderTreeState> {
  const doFetch = deps.fetch ?? fetch;
  const call = async (url: string, init?: RequestInit): Promise<Response> => {
    if (deps.signal?.aborted) throw abortError();
    try {
      return await doFetch(url, { ...init, signal: deps.signal });
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      throw new FolderCreateError("network");
    }
  };
  const post = async (name: string, parentId: string | null): Promise<Folder | "conflict"> => {
    const res = await call("/api/media/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, parentId }),
    });
    if (res.status === 409) return "conflict";
    if (res.status === 403 || res.status === 401) throw new FolderCreateError("forbidden");
    if (!res.ok) throw new FolderCreateError("server");
    try {
      return ((await res.json()) as { folder: Folder }).folder;
    } catch {
      throw new FolderCreateError("server");
    }
  };

  let rootId: string;
  let rootName: string;
  let byPath: Map<string, string>;
  if (deps.resume) {
    rootId = deps.resume.rootId;
    rootName = deps.resume.rootName;
    byPath = new Map(deps.resume.byPath);
  } else {
    let root: Folder | null = null;
    for (let n = 1; n <= ROOT_RETRIES && !root; n++) {
      const name = n === 1 ? base.rootName : `${base.rootName} (${n})`;
      const r = await post(name, base.parentId);
      if (r !== "conflict") root = r;
    }
    if (!root) throw new FolderCreateError("conflict");
    rootId = root.id;
    rootName = root.name;
    byPath = new Map<string, string>([["", root.id]]);
    deps.onProgress?.({ rootId, rootName, byPath: new Map(byPath) });
  }
  for (const path of folders) {
    if (byPath.has(path.join("/"))) continue;
    const parentId = byPath.get(path.slice(0, -1).join("/"));
    if (parentId === undefined) throw new FolderCreateError("server");
    const name = path[path.length - 1];
    let folder = await post(name, parentId);
    if (folder === "conflict") {
      const res = await call("/api/media/folders");
      if (!res.ok) throw new FolderCreateError("server");
      const list = ((await res.json()) as { folders?: Folder[] }).folders ?? [];
      const existing = list.find((f) => f.parentId === parentId && f.name.toLowerCase() === name.toLowerCase());
      if (!existing) throw new FolderCreateError("conflict");
      folder = existing;
    }
    byPath.set(path.join("/"), folder.id);
    deps.onProgress?.({ rootId, rootName, byPath: new Map(byPath) });
  }
  return { rootId, rootName, byPath };
}
