import type { UploadItem } from "./upload-queue"

export type UploadRowModel = { item: UploadItem; children: UploadItem[] }

/**
 * Regroupe le snapshot de la file : une ligne par envoi (fichier ordinaire ou groupe zip).
 * Les enfants d'un groupe ne sont jamais des lignes de premier niveau.
 */
export function toRows(items: UploadItem[]): UploadRowModel[] {
  const kids = new Map<string, UploadItem[]>()
  for (const i of items) {
    if (!i.groupId) continue
    const list = kids.get(i.groupId) ?? []
    list.push(i)
    kids.set(i.groupId, list)
  }
  return items.filter((i) => !i.groupId).map((item) => ({ item, children: kids.get(item.id) ?? [] }))
}
