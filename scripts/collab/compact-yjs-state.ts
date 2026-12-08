/**
 * Compaction ciblée d'un état Yjs gonflé (document_collab_states.yjs_state).
 *
 * Cause : @tiptap/y-tiptap 3.0.12 écrit une entrée par changement dans les maps
 * `__tiptap_position_migrations:*` sans jamais les retirer. L'état d'un document
 * peut peser des dizaines de Mio pour un contenu de quelques Kio. Même après
 * suppression des entrées, les pierres tombales restent dans l'historique Yjs :
 * seule une reconstruction depuis le fragment `default` les élimine.
 *
 * Le script reconstruit un Y.Doc neuf en clonant les nœuds du fragment `default`,
 * vérifie que le JSON ProseMirror reconstruit est strictement identique à l'original
 * (après un aller-retour d'encodage), puis remplace l'état par une mise à jour
 * conditionnelle sur l'ancienne valeur. Il n'affiche jamais le contenu, seulement des tailles.
 *
 * IMPORTANT : la reconstruction change les identités Yjs. Elle ne doit être jouée que
 * serveur collaboratif arrêté (ou document sans client) : un client qui garde l'ancien
 * état (onglet ouvert, cache IndexedDB) renverrait ses anciennes structures au serveur.
 *
 * Simulation par défaut ; --apply exige --confirm-db <nom de la base>.
 *   npx tsx scripts/collab/compact-yjs-state.ts [--document <uuid>] [--apply --confirm-db <base>]
 *     [--min-idle-minutes N] [--min-bytes N] [--regen-markdown] [--backup-dir <dossier>] [--report <fichier>]
 * Sauvegarde : l'ancienne valeur est écrite avant toute modification dans --backup-dir
 * (défaut ~/loriax-collab-backups), hors dépôt.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { Pool } from "pg";
import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import { POSITION_MIGRATIONS_PREFIX } from "@/lib/collab/position-migrations";
import { assertTargetAllowed, describeTarget, parseMode, requireDatabaseUrl, writeBackup, type RewriteMode } from "../media/lib/plan";

const FRAGMENT = "default";
const DEFAULT_MIN_IDLE = 10;
const DEFAULT_MIN_BYTES = 1_000_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CompactStatus =
  | "compacted"
  | "would_compact"
  | "skip_clean"
  | "skip_active"
  | "skip_unexpected_roots"
  | "skip_not_identical"
  | "skipped_concurrent"
  | "markdown_stale"
  | "error";

export interface CompactResult {
  status: CompactStatus;
  bytesBefore: number;
  bytesAfter: number;
  /** Entrées vivantes dans les journaux de migration avant compaction. */
  migrationEntries: number;
  next?: Uint8Array;
  reason?: string;
}

/**
 * Cœur pur : reconstruit l'état depuis le seul fragment `default`.
 * Aucune entrée/sortie ; testable sans base.
 */
export function compactState(state: Uint8Array): CompactResult {
  const old = new Y.Doc();
  Y.applyUpdate(old, state);
  const base = { bytesBefore: state.length, bytesAfter: state.length, migrationEntries: 0 };

  let entries = 0;
  const unexpected: string[] = [];
  for (const name of old.share.keys()) {
    if (name === FRAGMENT) continue;
    if (name.startsWith(POSITION_MIGRATIONS_PREFIX)) {
      entries += old.getMap(name).size;
      continue;
    }
    unexpected.push(name);
  }
  base.migrationEntries = entries;
  // Toute autre racine serait perdue par la reconstruction : refus.
  if (unexpected.length > 0) {
    return { ...base, status: "skip_unexpected_roots", reason: `${unexpected.length} racine(s) inattendue(s)` };
  }

  const fresh = new Y.Doc();
  const target = fresh.getXmlFragment(FRAGMENT);
  const nodes = old.getXmlFragment(FRAGMENT).toArray();
  fresh.transact(() => {
    target.insert(0, nodes.map((n) => n.clone() as Y.XmlElement | Y.XmlText));
  });
  const next = Y.encodeStateAsUpdate(fresh);

  // Vérification sur l'état tel qu'il sera relu depuis la base.
  const reloaded = new Y.Doc();
  Y.applyUpdate(reloaded, next);
  const jsonBefore = yDocToProsemirrorJSON(old, FRAGMENT);
  const jsonAfter = yDocToProsemirrorJSON(reloaded, FRAGMENT);
  if (!isDeepStrictEqual(jsonBefore, jsonAfter)) {
    return { ...base, status: "skip_not_identical", reason: "le JSON reconstruit diffère de l'original, rien écrit" };
  }
  if (next.length >= state.length) {
    return { ...base, bytesAfter: next.length, status: "skip_clean", reason: "aucun gain" };
  }
  return { ...base, bytesAfter: next.length, next, status: "would_compact" };
}

export interface CompactOptions {
  documentId?: string;
  minIdleMinutes: number;
  minBytes: number;
  regenMarkdown: boolean;
  backupDir: string;
  /** Appelé juste avant la mise à jour conditionnelle (tests de concurrence). */
  beforeWrite?: (documentId: string) => Promise<void>;
}

export interface CompactEntry {
  documentId: string;
  status: CompactStatus;
  bytesBefore: number;
  bytesAfter: number;
  migrationEntries: number;
  reason?: string;
}

async function processDocument(pool: Pool, documentId: string, mode: RewriteMode, opts: CompactOptions): Promise<CompactEntry> {
  const { rows } = await pool.query<{ yjs_state: string; idle_minutes: string }>(
    "SELECT yjs_state, extract(epoch FROM (now() - updated_at)) / 60 AS idle_minutes FROM document_collab_states WHERE document_id = $1",
    [documentId],
  );
  if (rows.length === 0) {
    return { documentId, status: "error", bytesBefore: 0, bytesAfter: 0, migrationEntries: 0, reason: "état introuvable" };
  }
  const stored = rows[0].yjs_state;
  const state = Buffer.from(stored, "base64");
  const res = compactState(state);
  const entry: CompactEntry = {
    documentId,
    status: res.status,
    bytesBefore: res.bytesBefore,
    bytesAfter: res.bytesAfter,
    migrationEntries: res.migrationEntries,
    reason: res.reason,
  };
  if (res.status !== "would_compact" || !res.next) return entry;

  if (Number(rows[0].idle_minutes) < opts.minIdleMinutes) {
    return { ...entry, status: "skip_active", reason: "état modifié récemment" };
  }
  if (!mode.apply) return entry;

  writeBackup(opts.backupDir, `compact-yjs-${documentId}`, [{ id: documentId, before: { documentId, yjsStateBefore: stored } }]);
  if (opts.beforeWrite) await opts.beforeWrite(documentId);
  const nextB64 = Buffer.from(res.next).toString("base64");
  const upd = await pool.query("UPDATE document_collab_states SET yjs_state = $2 WHERE document_id = $1 AND yjs_state = $3", [
    documentId,
    nextB64,
    stored,
  ]);
  if (upd.rowCount !== 1) return { ...entry, status: "skipped_concurrent", reason: "état modifié entre la lecture et l'écriture" };

  if (opts.regenMarkdown) {
    try {
      const { syncYjsToStorage } = await import("@/lib/collab/markdown-sync");
      const ydoc = new Y.Doc();
      Y.applyUpdate(ydoc, res.next);
      const ok = await syncYjsToStorage(documentId, ydoc, undefined, null, {
        commitMessage: "Compaction de l'état collaboratif",
        author: { name: "LorIAx Migration", email: "migration@loriax.local" },
        touchUpdatedAt: false,
      });
      if (!ok) return { ...entry, status: "markdown_stale", reason: "écriture Markdown échouée, état déjà compacté" };
    } catch (err) {
      return { ...entry, status: "markdown_stale", reason: `Markdown : ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  return { ...entry, status: "compacted" };
}

export async function compactCollabStates(pool: Pool, mode: RewriteMode, opts: CompactOptions): Promise<CompactEntry[]> {
  const entries: CompactEntry[] = [];
  let ids: string[];
  if (opts.documentId) {
    ids = [opts.documentId];
  } else {
    // Sélection par taille, sans charger les états volumineux en mémoire.
    const params: unknown[] = [opts.minBytes];
    const { rows } = await pool.query<{ document_id: string }>(
      "SELECT document_id FROM document_collab_states WHERE length(yjs_state) > $1 ORDER BY document_id",
      params,
    );
    ids = rows.map((r) => r.document_id);
    if (mode.limit !== undefined) ids = ids.slice(0, mode.limit);
  }
  for (const id of ids) {
    try {
      entries.push(await processDocument(pool, id, mode, opts));
    } catch (err) {
      entries.push({ documentId: id, status: "error", bytesBefore: 0, bytesAfter: 0, migrationEntries: 0, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return entries;
}

/** Extrait les options propres au script avant parseMode. */
export function splitOptions(argv: string[]): { rest: string[]; opts: CompactOptions } {
  const opts: CompactOptions = {
    minIdleMinutes: DEFAULT_MIN_IDLE,
    minBytes: DEFAULT_MIN_BYTES,
    regenMarkdown: false,
    backupDir: join(homedir(), "loriax-collab-backups"),
  };
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    const value = (): string => {
      const v = inline ?? argv[++i];
      if (v === undefined || v === "" || v.startsWith("--")) throw new Error(`Usage : ${flag} demande une valeur`);
      return v;
    };
    switch (flag) {
      case "--document": {
        const v = value();
        if (!UUID_RE.test(v)) throw new Error("Usage : --document demande un UUID");
        opts.documentId = v.toLowerCase();
        break;
      }
      case "--min-idle-minutes": {
        const n = Number(value());
        if (!Number.isFinite(n) || n < 0) throw new Error("Usage : --min-idle-minutes demande un nombre positif ou nul");
        opts.minIdleMinutes = n;
        break;
      }
      case "--min-bytes": {
        const n = Number(value());
        if (!Number.isFinite(n) || n < 0) throw new Error("Usage : --min-bytes demande un nombre positif ou nul");
        opts.minBytes = n;
        break;
      }
      case "--backup-dir":
        opts.backupDir = value();
        break;
      case "--regen-markdown":
        if (inline !== undefined) throw new Error("Usage : --regen-markdown n'accepte pas de valeur");
        opts.regenMarkdown = true;
        break;
      default:
        rest.push(a);
    }
  }
  return { rest, opts };
}

async function main(): Promise<void> {
  const { rest, opts } = splitOptions(process.argv.slice(2));
  const mode = parseMode(rest);
  if (mode.org) throw new Error("Usage : --org n'est pas supporté, utiliser --document");
  const url = requireDatabaseUrl();
  assertTargetAllowed(url, mode);
  const target = describeTarget(url);
  console.log(`Base cible : ${target} (${mode.apply ? "ÉCRITURE" : "simulation"})`);
  if (mode.apply) console.log(`Sauvegardes : ${opts.backupDir}`);
  const pool = new Pool({ connectionString: url });
  try {
    const entries = await compactCollabStates(pool, mode, opts);
    for (const e of entries) {
      console.log(
        `${e.documentId} ${e.status} ${e.bytesBefore} -> ${e.bytesAfter} octets, ${e.migrationEntries} entrée(s) de migration${e.reason ? ` (${e.reason})` : ""}`,
      );
    }
    const reportPath = mode.reportPath.endsWith("tmp/media-rewrite/report.json") ? "tmp/collab-compact/report.json" : mode.reportPath;
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, JSON.stringify({ target, apply: mode.apply, entries }, null, 2), "utf8");
    const bad = entries.filter((e) => e.status === "error" || e.status === "markdown_stale" || e.status === "skipped_concurrent");
    if (bad.length > 0) process.exitCode = 1;
    console.log(`${entries.length} document(s) examiné(s). Rapport : ${reportPath}`);
  } finally {
    await pool.end();
    process.exit(process.exitCode ?? 0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
