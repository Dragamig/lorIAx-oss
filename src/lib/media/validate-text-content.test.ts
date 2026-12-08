import { describe, expect, it } from "vitest";
import { validateUpload } from "./validate-upload";

const file = (name: string, buf: Buffer) => ({ name, size: buf.length, type: "text/plain" });

describe("validateUpload, contenu texte", () => {
  it("refuse un .txt contenant des octets nuls", async () => {
    const buf = Buffer.from([0x68, 0x69, 0x00, 0x41]);
    const r = await validateUpload(file("a.txt", buf), buf);
    expect(r.ok).toBe(false);
  });

  it("refuse un en-tête MZ, ELF ou PK", async () => {
    for (const head of [[0x4d, 0x5a], [0x7f, 0x45, 0x4c, 0x46], [0x50, 0x4b, 0x03, 0x04]]) {
      const buf = Buffer.from([...head, 0x41, 0x42, 0x43]);
      expect((await validateUpload(file("a.csv", buf), buf)).ok).toBe(false);
    }
  });

  it("accepte UTF-8, UTF-8 avec BOM et Windows-1252 accentué", async () => {
    const utf8 = Buffer.from("nom;ville\nÉlodie;Besançon\n");
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8]);
    const win = Buffer.from("nom;ville\r\n\xc9lodie;Besan\xe7on\r\n", "latin1");
    for (const b of [utf8, bom, win]) {
      expect((await validateUpload(file("a.csv", b), b)).ok).toBe(true);
    }
  });

  it("accepte l'UTF-16 avec BOM", async () => {
    const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("nom;ville\nÉlodie\n", "utf16le")]);
    expect((await validateUpload(file("a.txt", buf), buf)).ok).toBe(true);
  });

  it("refuse une forte proportion de caractères de contrôle", async () => {
    const buf = Buffer.from("\x01\x02\x03\x04\x05abc");
    expect((await validateUpload(file("a.md", buf), buf)).ok).toBe(false);
  });

  it("accepte csv et markdown légitimes, accents et retours compris", async () => {
    const csv = Buffer.from("nom;ville\r\nÉlodie;Besançon\r\n");
    const md = Buffer.from("# Titre\n\n\ttexte avec tabulation\n");
    expect((await validateUpload(file("a.csv", csv), csv)).ok).toBe(true);
    expect((await validateUpload(file("a.md", md), md)).ok).toBe(true);
  });
});
