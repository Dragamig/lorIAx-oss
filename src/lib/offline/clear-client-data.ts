import { signOut } from "next-auth/react";
import { DB_NAME } from "./constants";
import { countAll } from "./pending-queue";

const DOC_DB_PREFIX = "loriax-doc-";

function deleteDb(name: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function clearIndexedDb(): Promise<void> {
  try {
    const names = new Set<string>([DB_NAME]);
    if (typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      for (const db of dbs) {
        if (db.name && db.name.startsWith(DOC_DB_PREFIX)) names.add(db.name);
      }
    }
    await Promise.all([...names].map(deleteDb));
  } catch {
    /* purge best effort */
  }
}

async function clearCaches(): Promise<void> {
  try {
    if (typeof caches === "undefined") return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
  } catch {
    /* purge best effort */
  }
}

function clearWebStorage(): void {
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.clear();
  } catch {
    /* ignore */
  }
}

/** Purge tout le stockage client de l'app (IndexedDB, caches SW, web storage). Ne leve jamais. */
export async function clearClientData(): Promise<void> {
  try {
    await Promise.all([clearIndexedDb(), clearCaches()]);
    clearWebStorage();
  } catch {
    /* ne jamais empecher la deconnexion */
  }
}

/** Purge le stockage client puis deconnecte. */
export async function signOutAndClearClientData(
  options?: Parameters<typeof signOut>[0],
): Promise<void> {
  await clearClientData();
  await signOut(options);
}

/**
 * Vrai si une purge ferait perdre du travail non synchronisé : opérations en
 * file d'attente ou poste hors ligne (mises à jour Yjs locales non envoyées).
 */
export async function hasUnsyncedWork(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
    return (await countAll()) > 0;
  } catch {
    return false;
  }
}
