import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { ZIP_MAX_UNZIPPED_BYTES } from "./limits";
import { readZipEntry, ZipLimitError, mimeForName } from "./read-entry";
import type { ZipPlanEntry } from "./inspect-zip";
import { buildZip, patchAnnouncedSizes } from "./zip-test-utils";

async function load(bytes: Uint8Array) {
  return JSZip.loadAsync(bytes, { checkCRC32: false });
}
const planEntry = (path: string, size: number): ZipPlanEntry => ({
  path,
  name: path.split("/").pop()!,
  dirPath: path.split("/").slice(0, -1),
  size,
});

describe("readZipEntry", () => {
  it("lit une entrée et rend un File au bon nom et type MIME", async () => {
    const zip = await load(await buildZip({ "doc/a.png": "hello" }));
    const f = await readZipEntry(zip, planEntry("doc/a.png", 5), new AbortController().signal, { total: 0 });
    expect(f.name).toBe("a.png");
    expect(f.type).toBe("image/png");
    expect(f.size).toBe(5);
    expect(await f.text()).toBe("hello");
  });

  it("table extension vers MIME", () => {
    expect(mimeForName("a.PDF")).toBe("application/pdf");
    expect(mimeForName("a.mp4")).toBe("video/mp4");
    expect(mimeForName("a.xyz")).toBe("application/octet-stream");
  });

  it("lève ZipLimitError si le flux dépasse la taille annoncée", async () => {
    const bytes = patchAnnouncedSizes(await buildZip({ "a.txt": "0123456789" }), 3);
    const zip = await load(bytes);
    await expect(
      readZipEntry(zip, planEntry("a.txt", 3), new AbortController().signal, { total: 0 }),
    ).rejects.toBeInstanceOf(ZipLimitError);
  });

  it("s'arrête sur signal.abort", async () => {
    const zip = await load(await buildZip({ "a.txt": "abc" }));
    const ac = new AbortController();
    ac.abort();
    await expect(readZipEntry(zip, planEntry("a.txt", 3), ac.signal, { total: 0 })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("abandonne si le signal est levé pendant la lecture", async () => {
    const zip = await load(await buildZip({ "a.txt": "x".repeat(100_000) }));
    const ac = new AbortController();
    const p = readZipEntry(zip, planEntry("a.txt", 100_000), ac.signal, { total: 0 });
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });

  it("le budget cumulé dépassé arrête", async () => {
    const zip = await load(await buildZip({ "a.txt": "0123456789" }));
    const budget = { total: ZIP_MAX_UNZIPPED_BYTES - 5 };
    await expect(
      readZipEntry(zip, planEntry("a.txt", 10), new AbortController().signal, budget),
    ).rejects.toBeInstanceOf(ZipLimitError);
  });

  it("incrémente le budget des octets réellement lus", async () => {
    const zip = await load(await buildZip({ "a.txt": "0123456789" }));
    const budget = { total: 0 };
    await readZipEntry(zip, planEntry("a.txt", 10), new AbortController().signal, budget);
    expect(budget.total).toBe(10);
  });

  it("entrée absente de l'archive : erreur explicite", async () => {
    const zip = await load(await buildZip({ "a.txt": "x" }));
    await expect(readZipEntry(zip, planEntry("nope.txt", 1), new AbortController().signal, { total: 0 })).rejects.toThrow();
  });
});
