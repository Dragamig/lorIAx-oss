import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import { contentJsonToYjsState } from "@/lib/editor/json-to-yjs";
import {
  countPositionMigrationEntries,
  purgePositionMigrations,
  POSITION_MIGRATIONS_KEEP,
} from "./position-migrations";

const STORE = "__tiptap_position_migrations:root:default";

function contentJson() {
  return {
    type: "doc",
    content: Array.from({ length: 20 }, (_, i) => ({
      type: "paragraph",
      content: [{ type: "text", text: `Paragraphe ${i} lorem ipsum` }],
    })),
  };
}

function bloatedDoc(entries: number, clientId = 99): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, contentJsonToYjsState(contentJson() as never));
  const map = doc.getMap(STORE);
  for (let b = 0; b < entries; b += 5000) {
    doc.transact(() => {
      for (let i = b; i < Math.min(b + 5000, entries); i++) {
        map.set(`${clientId}:${i}`, {
          version: 1,
          client: clientId,
          clock: i,
          seen: Array.from({ length: 24 }, (_, k) => k * 3),
          transfers: [{ source: { client: clientId, clock: i, length: 1 }, target: null }],
        });
      }
    });
  }
  return doc;
}

describe("purgePositionMigrations", () => {
  it("ne fait rien sous le seuil", () => {
    const doc = bloatedDoc(500);
    const before = Y.encodeStateAsUpdate(doc).length;
    expect(purgePositionMigrations(doc).removed).toBe(0);
    expect(Y.encodeStateAsUpdate(doc).length).toBe(before);
  });

  it("purge un journal de 150 000 entrées, garde les plus récentes et ne touche pas au contenu", () => {
    const doc = bloatedDoc(150_000);
    const jsonBefore = yDocToProsemirrorJSON(doc, "default");
    const sizeBefore = Y.encodeStateAsUpdate(doc).length;
    expect(countPositionMigrationEntries(doc)).toBe(150_000);

    const res = purgePositionMigrations(doc);
    expect(res.removed).toBe(150_000 - POSITION_MIGRATIONS_KEEP);
    expect(countPositionMigrationEntries(doc)).toBe(POSITION_MIGRATIONS_KEEP);
    expect(doc.getMap(STORE).has("99:149999")).toBe(true);
    expect(doc.getMap(STORE).has("99:0")).toBe(false);
    expect(yDocToProsemirrorJSON(doc, "default")).toEqual(jsonBefore);

    // Taille encodée après purge, GC compris : les pierres tombales des clés restent.
    const sizeAfter = Y.encodeStateAsUpdate(doc).length;
    const reloaded = new Y.Doc();
    Y.applyUpdate(reloaded, Y.encodeStateAsUpdate(doc));
    const sizeReloaded = Y.encodeStateAsUpdate(reloaded).length;
    console.info(`[mesure] avant=${sizeBefore} après=${sizeAfter} rechargé=${sizeReloaded}`);
    expect(sizeAfter).toBeLessThan(sizeBefore / 3);
    expect(sizeReloaded).toBeLessThan(16 * 1024 * 1024);
  }, 120_000);

  it("propage la suppression à un client déjà synchronisé", () => {
    const server = bloatedDoc(3000);
    const client = new Y.Doc();
    Y.applyUpdate(client, Y.encodeStateAsUpdate(server));
    server.on("update", (u: Uint8Array) => Y.applyUpdate(client, u));
    purgePositionMigrations(server, { maxEntries: 100, keep: 10 });
    expect(client.getMap(STORE).size).toBe(10);
    expect(yDocToProsemirrorJSON(client, "default")).toEqual(yDocToProsemirrorJSON(server, "default"));
  });

  it("ignore les maps qui ne sont pas des journaux de migration", () => {
    const doc = bloatedDoc(10);
    const other = doc.getMap("autre");
    for (let i = 0; i < 2000; i++) other.set(`k${i}`, i);
    purgePositionMigrations(doc, { maxEntries: 5, keep: 1 });
    expect(other.size).toBe(2000);
  });
});
