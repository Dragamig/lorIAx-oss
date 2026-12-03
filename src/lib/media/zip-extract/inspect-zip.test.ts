import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

import { announcedSize, inspectZip } from "./inspect-zip";
import { ZIP_MAX_FILES, ZIP_MAX_SOURCE_BYTES } from "./limits";
import { buildZip, patchAnnouncedSizes, patchCentralDirectory, toFile } from "./zip-test-utils";

async function ok(files: Record<string, string>, dirs: string[] = []) {
  const r = await inspectZip(toFile(await buildZip(files, { dirs })));
  if (!r.ok) throw new Error(`refus inattendu: ${r.reason}`);
  return r;
}

describe("inspectZip", () => {
  it("plan d'un zip simple (3 fichiers, 1 sous-dossier)", async () => {
    const r = await ok({ "a.png": "aaa", "doc/b.pdf": "bb", "doc/c.txt": "c" });
    expect(r.entries.map((e) => e.path).sort()).toEqual(["a.png", "doc/b.pdf", "doc/c.txt"]);
    const b = r.entries.find((e) => e.path === "doc/b.pdf")!;
    expect(b).toMatchObject({ name: "b.pdf", dirPath: ["doc"], size: 2 });
    expect(r.totalBytes).toBe(6);
    expect(r.folders).toEqual([["doc"]]);
    expect(r.ignored).toEqual([]);
  });

  it("ignore __MACOSX/ et ._fichier", async () => {
    const r = await ok({ "a.png": "a", "__MACOSX/._a.png": "x", "__MACOSX/doc/b.png": "y", "doc/._b.png": "z" });
    expect(r.entries.map((e) => e.path)).toEqual(["a.png"]);
    const byPath = Object.fromEntries(r.ignored.map((i) => [i.path, i.reason]));
    expect(byPath["__MACOSX/._a.png"]).toBe("macosx");
    expect(byPath["__MACOSX/doc/b.png"]).toBe("macosx");
    expect(byPath["doc/._b.png"]).toBe("hidden");
  });

  it("ignore .DS_Store, Thumbs.db et fichiers cachés", async () => {
    const r = await ok({ "a.png": "a", ".DS_Store": "x", "doc/.DS_Store": "x", "Thumbs.db": "x", ".hidden.txt": "x", ".git/config.txt": "x" });
    expect(r.entries.map((e) => e.path)).toEqual(["a.png"]);
    const byPath = Object.fromEntries(r.ignored.map((i) => [i.path, i.reason]));
    expect(byPath[".DS_Store"]).toBe("dsstore");
    expect(byPath["doc/.DS_Store"]).toBe("dsstore");
    expect(byPath["Thumbs.db"]).toBe("dsstore");
    expect(byPath[".hidden.txt"]).toBe("hidden");
    expect(byPath[".git/config.txt"]).toBe("hidden");
  });

  it("ignore un chemin avec .. (unsafeOriginalName)", async () => {
    const r = await ok({ "ok.png": "a", "../evil.png": "x", "a/../../evil2.png": "x", "a/../b.png": "x" });
    expect(r.entries.map((e) => e.path)).toEqual(["ok.png"]);
    expect(r.ignored.filter((i) => i.reason === "unsafe_path")).toHaveLength(3);
    expect(r.entries.some((e) => e.name.includes("evil"))).toBe(false);
  });

  it("ignore chemin absolu, antislash et lettre de lecteur", async () => {
    const r = await ok({ "ok.png": "a", "/abs.png": "x", "dir\\win.png": "x", "C:/drive.png": "x", "c:x.png": "x", "nul\u0000.png": "x" });
    expect(r.entries.map((e) => e.path)).toEqual(["ok.png"]);
    expect(r.ignored.filter((i) => i.reason === "unsafe_path")).toHaveLength(5);
  });

  it("ignore extension refusée (exe, sh, sans extension) avec reason type_refused", async () => {
    const r = await ok({ "a.png": "a", "run.exe": "x", "script.sh": "x", "Makefile": "x" });
    expect(r.entries.map((e) => e.path)).toEqual(["a.png"]);
    expect(r.ignored.filter((i) => i.reason === "type_refused").map((i) => i.path).sort()).toEqual(["Makefile", "run.exe", "script.sh"]);
  });

  it("ignore fichier vide de 0 octet", async () => {
    const r = await ok({ "a.png": "a", "empty.txt": "" });
    expect(r.entries.map((e) => e.path)).toEqual(["a.png"]);
    expect(r.ignored).toEqual([{ path: "empty.txt", reason: "empty" }]);
  });

  it("refuse > 500 fichiers (too_many_files, compte renvoyé)", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < ZIP_MAX_FILES + 1; i++) files[`f${i}.txt`] = "x";
    const r = await inspectZip(toFile(await buildZip(files)));
    expect(r).toMatchObject({ ok: false, reason: "too_many_files", files: ZIP_MAX_FILES + 1 });
  });

  it("refuse > 2 Go annoncés (too_big)", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 45; i++) files[`f${i}.txt`] = "x";
    const bytes = patchAnnouncedSizes(await buildZip(files), 50 * 1024 * 1024);
    const r = await inspectZip(toFile(bytes));
    expect(r).toMatchObject({ ok: false, reason: "too_big" });
    expect((r as { bytes: number }).bytes).toBe(45 * 50 * 1024 * 1024);
  });

  it("refuse un zip source au-delà de ZIP_MAX_SOURCE_BYTES (1 Go) sans le lire", async () => {
    expect(ZIP_MAX_SOURCE_BYTES).toBe(1024 ** 3);
    const fake = { size: ZIP_MAX_SOURCE_BYTES + 1, name: "big.zip", type: "application/zip", arrayBuffer: vi.fn() } as unknown as File;
    const r = await inspectZip(fake);
    expect(r).toMatchObject({ ok: false, reason: "too_big" });
    expect(fake.arrayBuffer).not.toHaveBeenCalled();
  });

  it("entrée dépassant maxUploadBytesFor ignorée avec too_large_entry", async () => {
    const bytes = patchCentralDirectory(await buildZip({ "a.png": "a", "big.pdf": "b", "film.mp4": "c" }), (v, off) => {
      const nameLen = v.getUint16(off + 28, true);
      const name = String.fromCharCode(...new Uint8Array(v.buffer, off + 46, nameLen));
      if (name === "big.pdf") v.setUint32(off + 24, 50 * 1024 * 1024 + 1, true);
      if (name === "film.mp4") v.setUint32(off + 24, 200 * 1024 * 1024, true); // OK pour une vidéo
    });
    const r = await inspectZip(toFile(bytes));
    if (!r.ok) throw new Error("refus inattendu");
    expect(r.entries.map((e) => e.path).sort()).toEqual(["a.png", "film.mp4"]);
    expect(r.ignored).toEqual([{ path: "big.pdf", reason: "too_large_entry" }]);
  });

  it("zip illisible (octets aléatoires) renvoie unreadable sans lever", async () => {
    const junk = new Uint8Array(512).map((_, i) => (i * 37 + 11) % 251);
    await expect(inspectZip(toFile(junk))).resolves.toEqual({ ok: false, reason: "unreadable" });
  });

  it("zip entièrement ignoré renvoie empty", async () => {
    const r = await inspectZip(toFile(await buildZip({ "__MACOSX/._a": "x", ".DS_Store": "x", "run.exe": "x" })));
    expect(r).toMatchObject({ ok: false, reason: "empty" });
  });

  it("aucune décompression pendant inspectZip", async () => {
    const proto = Object.getPrototypeOf(new JSZip().file("a", "b").file("a")!);
    const spies = ["async", "internalStream", "nodeStream"].map((m) => vi.spyOn(proto, m));
    await ok({ "a.png": "aaa", "doc/b.pdf": "bb" });
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("n'utilise que les tailles annoncées (pas le contenu)", async () => {
    const bytes = patchAnnouncedSizes(await buildZip({ "a.png": "aaa" }), 7);
    const r = await inspectZip(toFile(bytes));
    if (!r.ok) throw new Error("refus inattendu");
    expect(r.entries[0].size).toBe(7);
    expect(r.totalBytes).toBe(7);
  });

  it("décode un nom CP437 (zip ancien sans drapeau UTF-8) sans échouer", async () => {
    const bytes = await buildZip({ "x_.png": "a" });
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    for (let i = 0; i + 4 < bytes.length; i++) {
      // jszip relit le nom dans l'en-tête local : patcher local (+30) et central (+46).
      if (view.getUint32(i, true) === 0x04034b50) bytes[i + 30 + 1] = 0x82; // CP437 0x82 = é
      if (view.getUint32(i, true) === 0x02014b50) bytes[i + 46 + 1] = 0x82;
    }
    const r = await inspectZip(toFile(bytes));
    if (!r.ok) throw new Error("refus inattendu");
    expect(r.entries[0].name).toBe("xé.png");
  });

  it("garde un nom UTF-8 valide", async () => {
    const r = await ok({ "café/été.png": "a", "z.png": "b" });
    expect(r.entries[0]).toMatchObject({ name: "été.png", dirPath: ["café"] });
  });

  describe("announcedSize (accès isolé à l'interne de jszip)", () => {
    it("lit la taille annoncée d'une entrée chargée", async () => {
      const zip = await JSZip.loadAsync(await buildZip({ "a.txt": "abcd", "vide.txt": "" }));
      expect(announcedSize(zip.files["a.txt"])).toBe(4);
      expect(announcedSize(zip.files["vide.txt"])).toBe(0);
    });

    it("renvoie null si la structure interne n'est pas celle attendue", () => {
      expect(announcedSize({} as unknown as JSZip.JSZipObject)).toBeNull();
      expect(announcedSize({ _data: { uncompressedSize: "x" } } as unknown as JSZip.JSZipObject)).toBeNull();
    });
  });
});

describe("inspectZip : annuaire démesuré", () => {
  it("refuse au-delà de 10 x ZIP_MAX_FILES entrées, même ignorées", async () => {
    const files: Record<string, string> = { "a.png": "x" };
    for (let i = 0; i < ZIP_MAX_FILES * 10; i++) files[`__MACOSX/f${i}`] = "x";
    const r = await inspectZip(toFile(await buildZip(files)));
    expect(r).toMatchObject({ ok: false, reason: "too_many_files" });
  });
});
