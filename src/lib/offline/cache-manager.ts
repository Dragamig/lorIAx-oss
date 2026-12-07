import {
  cacheSpace,
  cacheDocumentTree,
  cacheDocument,
  type CachedDocumentTreeItem,
} from "./db";
import {
  MAX_CACHE_AGE_DAYS,
  STORE_SPACES,
  STORE_DOCUMENT_TREE,
  STORE_DOCUMENT_CONTENT,
  STORE_USER_PROFILE,
  DB_NAME,
  DB_VERSION,
} from "./constants";
import { openDB } from "idb";
import { logger } from "../logger";
import { isOfflineCacheable } from "./offline-policy";

// ─── Higher-level cache operations ───────────────────────────────────────────

/**
 * Store all spaces in the offline cache.
 */
export async function populateSpacesCache(
  spaces: Array<Record<string, unknown>>,
): Promise<void> {
  try {
    await Promise.all(
      spaces.map((space) => {
        if (typeof space.slug !== 'string') {
          return Promise.resolve();
        }
        // Espace confidentiel ou secret : jamais de copie hors ligne (ASVS V14.3.3).
        if (!isOfflineCacheable(typeof space.classification === "string" ? space.classification : null)) {
          return Promise.resolve();
        }
        return cacheSpace(space.slug, space);
      }),
    );
  } catch (err) {
    logger.error({ err }, '[cache] IndexedDB error in populateSpacesCache');
  }
}

/**
 * Store the document tree for a given space.
 */
export async function populateDocTreeCache(
  spaceSlug: string,
  docs: CachedDocumentTreeItem[],
  spaceClassification?: string | null,
): Promise<void> {
  // Les titres d'un espace confidentiel ou secret ne sont pas conservés (ASVS V14.3.3).
  if (!isOfflineCacheable(spaceClassification)) return;
  try {
    await cacheDocumentTree(spaceSlug, docs);
  } catch (err) {
    logger.error({ err }, '[cache] IndexedDB error in populateDocTreeCache');
  }
}

/**
 * Store a single document's content.
 */
export async function populateDocumentCache(
  docId: string,
  data: {
    markdown: string;
    title: string;
    icon: string | null;
    classification: string | null;
    spaceSlug: string;
    updatedAt: string;
  },
): Promise<void> {
  if (!isOfflineCacheable(data.classification)) return;
  try {
    await cacheDocument(docId, data);
  } catch (err) {
    logger.error({ err }, '[cache] IndexedDB error in populateDocumentCache');
  }
}

/**
 * Remove cached entries older than `maxAgeDays` (default 30).
 */
export async function evictStaleEntries(maxAgeDays: number = MAX_CACHE_AGE_DAYS): Promise<void> {
  try {
    const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
    const cutoff = Date.now() - maxAgeMs;

    const db = await openDB(DB_NAME, DB_VERSION);

    const storeNames = [
      STORE_SPACES,
      STORE_DOCUMENT_TREE,
      STORE_DOCUMENT_CONTENT,
      STORE_USER_PROFILE,
    ] as const;

    for (const storeName of storeNames) {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      let cursor = await store.openCursor();

      while (cursor) {
        const cachedAt = (cursor.value as Record<string, unknown>)?.cachedAt;
        if (typeof cachedAt === "number" && cachedAt < cutoff) {
          await cursor.delete();
        }
        cursor = await cursor.continue();
      }

      await tx.done;
    }
  } catch (err) {
    logger.error({ err }, '[cache] IndexedDB error in evictStaleEntries');
  }
  await evictStaleDocDatabases(maxAgeDays);
}

const DOC_DB_PREFIX = "loriax-doc-";
const DOC_STAMP_PREFIX = "loriax-doc-lastwrite:";
export const OFFLINE_PURGE_KEY = "offline-purge-v2";

function readStamp(name: string): number | null {
  try {
    const v = Number(localStorage.getItem(DOC_STAMP_PREFIX + name));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Date de dernière utilisation d'une base Yjs `loriax-doc-*`, à appeler à l'ouverture. */
export function touchDocDatabase(name: string): void {
  try {
    localStorage.setItem(DOC_STAMP_PREFIX + name, String(Date.now()));
  } catch {
    /* best effort */
  }
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Supprime les bases Yjs `loriax-doc-*` inutilisées depuis plus de `maxAgeDays` (ASVS V14.3.3).
 * Une base sans date connue (créée avant ce mécanisme) reçoit la date du jour : elle est
 * purgée à l'expiration du délai si elle n'est plus ouverte.
 */
export async function evictStaleDocDatabases(maxAgeDays: number = MAX_CACHE_AGE_DAYS): Promise<void> {
  try {
    if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return;
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    const dbs = await indexedDB.databases();
    for (const { name } of dbs) {
      if (!name || !name.startsWith(DOC_DB_PREFIX)) continue;
      const stamp = readStamp(name);
      if (stamp === null) {
        touchDocDatabase(name);
      } else if (stamp < cutoff) {
        await deleteDatabase(name);
        try {
          localStorage.removeItem(DOC_STAMP_PREFIX + name);
        } catch {
          /* best effort */
        }
      }
    }
  } catch (err) {
    logger.error({ err }, "[cache] error in evictStaleDocDatabases");
  }
}

/**
 * Passe unique par version de schéma : retire des magasins hors ligne toute copie d'un
 * contenu confidentiel ou secret mise en cache par une version antérieure (ASVS V14.3.3).
 */
export async function purgeConfidentialOfflineCopies(): Promise<void> {
  try {
    if (localStorage.getItem(OFFLINE_PURGE_KEY)) return;
  } catch {
    return;
  }
  try {
    const db = await openDB(DB_NAME, DB_VERSION);
    const blockedSlugs = new Set<string>();

    const spaces = db.transaction(STORE_SPACES, "readwrite");
    let c = await spaces.objectStore(STORE_SPACES).openCursor();
    while (c) {
      const v = c.value as { slug?: string; classification?: unknown };
      if (!isOfflineCacheable(typeof v.classification === "string" ? v.classification : null)) {
        if (typeof v.slug === "string") blockedSlugs.add(v.slug);
        await c.delete();
      }
      c = await c.continue();
    }
    await spaces.done;

    const tree = db.transaction(STORE_DOCUMENT_TREE, "readwrite");
    let t = await tree.objectStore(STORE_DOCUMENT_TREE).openCursor();
    while (t) {
      const v = t.value as { spaceSlug?: string };
      if (typeof v.spaceSlug === "string" && blockedSlugs.has(v.spaceSlug)) await t.delete();
      t = await t.continue();
    }
    await tree.done;

    const docs = db.transaction(STORE_DOCUMENT_CONTENT, "readwrite");
    let d = await docs.objectStore(STORE_DOCUMENT_CONTENT).openCursor();
    while (d) {
      const v = d.value as { classification?: unknown; spaceSlug?: string };
      const cls = typeof v.classification === "string" ? v.classification : null;
      if (!isOfflineCacheable(cls) || (typeof v.spaceSlug === "string" && blockedSlugs.has(v.spaceSlug))) {
        await d.delete();
      }
      d = await d.continue();
    }
    await docs.done;
    localStorage.setItem(OFFLINE_PURGE_KEY, "1");
  } catch (err) {
    logger.error({ err }, "[cache] IndexedDB error in purgeConfidentialOfflineCopies");
  }
}

/**
 * Supprime toute copie locale d'un document (contenu hors ligne et base Yjs), à appeler
 * quand son niveau de classification passe à `confidential` ou `secret`.
 */
export async function purgeDocumentOfflineCopy(docId: string): Promise<void> {
  try {
    const db = await openDB(DB_NAME, DB_VERSION);
    await db.delete(STORE_DOCUMENT_CONTENT, docId);
  } catch (err) {
    logger.error({ err }, '[cache] IndexedDB error in purgeDocumentOfflineCopy');
  }
  try {
    indexedDB.deleteDatabase(`loriax-doc-${docId}`);
  } catch {
    /* best effort */
  }
}

// Re-export read helpers for convenience
export { getCachedSpaces, getCachedDocumentTree } from "./db";
