import * as Y from "yjs";

/**
 * Journal de migrations de position de @tiptap/y-tiptap (maps racine
 * `__tiptap_position_migrations:*`). La version 3.0.12 y écrit une entrée par
 * changement de contenu sans jamais la retirer (la purge côté client arrive en
 * 3.1.0, `clearPositionMigrations`). Sur un document très édité, le journal
 * dépasse le contenu de plusieurs ordres de grandeur.
 *
 * Ces maps ne contiennent aucune donnée utilisateur : le contenu vit dans le
 * fragment `default`, jamais touché ici. Seules les entrées les plus anciennes
 * (plus petite horloge) sont supprimées, dans une transaction serveur, afin
 * que la suppression se propage aux clients connectés.
 */
export const POSITION_MIGRATIONS_PREFIX = "__tiptap_position_migrations:";

/** Origine de la transaction de purge (reconnaissable, exclue de l'historique d'annulation). */
export const POSITION_MIGRATIONS_PURGE_ORIGIN = "loriax-position-migrations-purge";

/** Au-delà de ce nombre d'entrées vivantes dans un journal, la purge se déclenche. */
export const POSITION_MIGRATIONS_MAX_ENTRIES = 1000;

/** Entrées les plus récentes conservées par journal lors d'une purge. */
export const POSITION_MIGRATIONS_KEEP = 50;

function storeNames(doc: Y.Doc): string[] {
  return [...doc.share.keys()].filter((name) => name.startsWith(POSITION_MIGRATIONS_PREFIX));
}

/** Nombre total d'entrées vivantes dans les journaux de migrations de position. */
export function countPositionMigrationEntries(doc: Y.Doc): number {
  let total = 0;
  for (const name of storeNames(doc)) total += doc.getMap(name).size;
  return total;
}

/** Horloge portée par une clé `client:clock` ; NaN si la clé a un autre format. */
function clockOf(key: string): number {
  return Number(key.slice(key.lastIndexOf(":") + 1));
}

export interface PurgeResult {
  /** Entrées supprimées. */
  removed: number;
  /** Journaux examinés. */
  stores: number;
}

/**
 * Supprime les entrées les plus anciennes d'un journal dès qu'il dépasse
 * `maxEntries`, en gardant les `keep` plus récentes. Sans effet sous le seuil.
 */
export function purgePositionMigrations(
  doc: Y.Doc,
  options: { maxEntries?: number; keep?: number } = {},
): PurgeResult {
  const maxEntries = options.maxEntries ?? POSITION_MIGRATIONS_MAX_ENTRIES;
  const keep = Math.max(0, options.keep ?? POSITION_MIGRATIONS_KEEP);
  const doomed: Array<{ map: Y.Map<unknown>; keys: string[] }> = [];
  let stores = 0;
  for (const name of storeNames(doc)) {
    stores += 1;
    const map = doc.getMap(name);
    if (map.size <= maxEntries) continue;
    const keys = [...map.keys()];
    // Les clés sans horloge lisible sont traitées comme les plus anciennes.
    keys.sort((a, b) => {
      const ca = clockOf(a);
      const cb = clockOf(b);
      return (Number.isNaN(ca) ? -1 : ca) - (Number.isNaN(cb) ? -1 : cb);
    });
    doomed.push({ map: map as Y.Map<unknown>, keys: keys.slice(0, Math.max(0, keys.length - keep)) });
  }
  const removed = doomed.reduce((n, d) => n + d.keys.length, 0);
  if (removed === 0) return { removed: 0, stores };
  doc.transact((tr) => {
    tr.meta.set("addToHistory", false);
    for (const { map, keys } of doomed) for (const key of keys) map.delete(key);
  }, POSITION_MIGRATIONS_PURGE_ORIGIN);
  return { removed, stores };
}
