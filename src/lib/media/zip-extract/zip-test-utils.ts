import JSZip from "jszip";

const CD_SIG = 0x02014b50;

/** Génère un zip (STORE) à partir de { chemin: contenu }. */
export async function buildZip(
  files: Record<string, string | Uint8Array>,
  opts: { dirs?: string[] } = {},
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content, { createFolders: false });
  for (const d of opts.dirs ?? []) zip.file(d.endsWith("/") ? d : `${d}/`, "", { dir: true });
  return zip.generateAsync({ type: "uint8array", compression: "STORE" });
}

/** Parcourt l'annuaire central et applique `fn(view, offset, index)` à chaque entrée. */
export function patchCentralDirectory(
  bytes: Uint8Array,
  fn: (view: DataView, offset: number, index: number) => void,
): Uint8Array {
  const copy = new Uint8Array(bytes);
  const view = new DataView(copy.buffer);
  let index = 0;
  for (let i = 0; i + 46 <= copy.length; i++) {
    if (view.getUint32(i, true) === CD_SIG) {
      fn(view, i, index++);
      i += 45;
    }
  }
  return copy;
}

/** Réécrit la taille décompressée annoncée de chaque entrée de l'annuaire central. */
export function patchAnnouncedSizes(bytes: Uint8Array, size: number | ((i: number) => number)): Uint8Array {
  return patchCentralDirectory(bytes, (view, off, i) => {
    view.setUint32(off + 24, typeof size === "function" ? size(i) : size, true);
  });
}

export function toFile(bytes: Uint8Array, name = "archive.zip"): File {
  return new File([bytes as unknown as BlobPart], name, { type: "application/zip" });
}
