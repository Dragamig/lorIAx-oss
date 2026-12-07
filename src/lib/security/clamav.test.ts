import net from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ audit: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ auditLog: h.audit }));
vi.mock("@/lib/logger", () => ({ default: { warn: h.warn, error: h.error, info: vi.fn() } }));

import { scanUpload, clamdMaxBytes } from "./clamav";

type Fake = { port: number; received: Buffer[]; close: () => Promise<void> };

/** Faux clamd : lit INSTREAM jusqu'au bloc de longueur 0, puis répond. */
async function fakeClamd(reply: string, opts: { silent?: boolean } = {}): Promise<Fake> {
  const received: Buffer[] = [];
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      received.push(d);
      if (opts.silent) return;
      const start = buf.indexOf("zINSTREAM\0");
      if (start < 0) return;
      let off = start + 10;
      while (buf.length >= off + 4) {
        const len = buf.readUInt32BE(off);
        if (len === 0) return void sock.end(reply + "\0");
        off += 4 + len;
      }
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  return { port, received, close: () => new Promise((r) => server.close(() => r())) };
}

const ctx = { userId: "u1", fileName: "a.pdf", source: "test" };
let fake: Fake | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.CLAMD_HOST;
  delete process.env.CLAMD_PORT;
  delete process.env.CLAMD_TIMEOUT_MS;
  delete process.env.CLAMD_MAX_BYTES;
});
afterEach(async () => {
  await fake?.close();
  fake = null;
});

describe("scanUpload", () => {
  it("sans CLAMD_HOST : aucun effet, aucune connexion", async () => {
    expect(await scanUpload(Buffer.from("x"), ctx)).toEqual({ ok: true });
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("fichier sain : ok, protocole INSTREAM respecté", async () => {
    fake = await fakeClamd("stream: OK");
    process.env.CLAMD_HOST = "127.0.0.1";
    process.env.CLAMD_PORT = String(fake.port);
    expect(await scanUpload(Buffer.from("bonjour"), ctx)).toEqual({ ok: true });
    const all = Buffer.concat(fake.received);
    expect(all.subarray(0, 10).toString()).toBe("zINSTREAM\0");
    expect(all.readUInt32BE(10)).toBe(7);
    expect(all.subarray(14, 21).toString()).toBe("bonjour");
    expect(all.readUInt32BE(21)).toBe(0);
  });

  it("fichier infecté : 422 et journal de sécurité", async () => {
    fake = await fakeClamd("stream: Eicar-Test-Signature FOUND");
    process.env.CLAMD_HOST = "127.0.0.1";
    process.env.CLAMD_PORT = String(fake.port);
    const v = await scanUpload(Buffer.from("X5O!"), ctx);
    expect(v).toMatchObject({ ok: false, status: 422 });
    expect(h.audit).toHaveBeenCalledWith(
      "upload_malware_blocked",
      "u1",
      expect.objectContaining({ fileName: "a.pdf", virusName: "Eicar-Test-Signature" }),
    );
  });

  it("clamd injoignable : refus 503 générique (fail-closed) et log", async () => {
    const tmp = await fakeClamd("stream: OK");
    const port = tmp.port;
    await tmp.close();
    process.env.CLAMD_HOST = "127.0.0.1";
    process.env.CLAMD_PORT = String(port);
    const v = await scanUpload(Buffer.from("x"), ctx);
    expect(v).toMatchObject({ ok: false, status: 503 });
    expect((v as { error: string }).error).not.toMatch(/127\.0\.0\.1|ECONN/);
    expect(h.error).toHaveBeenCalled();
  });

  it("réponse ERROR ou absence de réponse : refus 503", async () => {
    fake = await fakeClamd("stream: Unknown command ERROR");
    process.env.CLAMD_HOST = "127.0.0.1";
    process.env.CLAMD_PORT = String(fake.port);
    expect(await scanUpload(Buffer.from("x"), ctx)).toMatchObject({ ok: false, status: 503 });
    await fake.close();
    fake = await fakeClamd("", { silent: true });
    process.env.CLAMD_PORT = String(fake.port);
    process.env.CLAMD_TIMEOUT_MS = "150";
    expect(await scanUpload(Buffer.from("x"), ctx)).toMatchObject({ ok: false, status: 503 });
  });

  it("au-delà de CLAMD_MAX_BYTES : refus 413 explicite sans contacter clamd (relecture thème 1, constat A3)", async () => {
    fake = await fakeClamd("stream: OK");
    process.env.CLAMD_HOST = "127.0.0.1";
    process.env.CLAMD_PORT = String(fake.port);
    process.env.CLAMD_MAX_BYTES = "10";
    const v = await scanUpload(Buffer.alloc(11), ctx);
    expect(v).toMatchObject({ ok: false, status: 413 });
    expect((v as { error: string }).error).toMatch(/antivirus/i);
    expect(fake.received).toHaveLength(0);
    expect(await scanUpload(Buffer.alloc(10), ctx)).toEqual({ ok: true });
  });

  it("clamd répond « size limit exceeded » : 413 avec message distinct de l'indisponibilité", async () => {
    fake = await fakeClamd("INSTREAM size limit exceeded. ERROR");
    process.env.CLAMD_HOST = "127.0.0.1";
    process.env.CLAMD_PORT = String(fake.port);
    const v = await scanUpload(Buffer.from("x"), ctx);
    expect(v).toMatchObject({ ok: false, status: 413 });
    expect((v as { error: string }).error).toMatch(/StreamMaxLength|limite/i);
  });

  it("clamdMaxBytes : défaut 200 Mo (plafond métier vidéo), surchargeable", () => {
    expect(clamdMaxBytes()).toBe(200 * 1024 * 1024);
    process.env.CLAMD_MAX_BYTES = "1000";
    expect(clamdMaxBytes()).toBe(1000);
  });
});
