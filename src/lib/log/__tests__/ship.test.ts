import { describe, it, expect, vi } from "vitest";
import { createShipper, shipperFromEnv } from "../ship";

describe("expédition de journaux", () => {
  it("désactivée sans LOG_SHIP_URL ou avec une URL invalide", () => {
    expect(shipperFromEnv({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(shipperFromEnv({ LOG_SHIP_URL: "pas une url" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(shipperFromEnv({ LOG_SHIP_URL: "http://c.test/x", NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
  it("envoie un lot NDJSON authentifié", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 200 }));
    const s = createShipper({ url: "https://c.test/in", token: "t0k", fetchImpl: fetchImpl as unknown as typeof fetch, flushMs: 60_000 });
    s.write('{"a":1}\n');
    s.write('{"b":2}\n');
    await s.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://c.test/in");
    expect(init.headers.authorization).toBe("Bearer t0k");
    expect(init.body).toBe('{"a":1}\n{"b":2}\n');
    s.stop();
  });
  it("tolère un collecteur absent : ne lève jamais, compte l'échec", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const s = createShipper({ url: "https://c.test/in", fetchImpl: fetchImpl as unknown as typeof fetch, flushMs: 60_000 });
    s.write("{}");
    await expect(s.flush()).resolves.toBeUndefined();
    expect(s.stats().failures).toBe(1);
    s.stop();
  });
  it("remet le lot en file après un échec et le renvoie après l'attente", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("HTTP 500"))
      .mockResolvedValue(new Response("", { status: 200 }));
    const s = createShipper({ url: "https://c.test/in", fetchImpl: fetchImpl as unknown as typeof fetch, flushMs: 60_000, backoffMs: 20 });
    s.write("a");
    s.write("b");
    await s.flush();
    expect(s.stats()).toMatchObject({ queued: 2, dropped: 0, failures: 1 });
    await s.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 40));
    await s.flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect((fetchImpl.mock.calls[1] as unknown as [string, { body: string }])[1].body).toBe("a\nb\n");
    expect(s.stats().queued).toBe(0);
    s.stop();
  });
  it("abandonne un lot après maxRetries échecs consécutifs", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    const s = createShipper({ url: "https://c.test/in", fetchImpl: fetchImpl as unknown as typeof fetch, flushMs: 60_000, backoffMs: 1, maxRetries: 2 });
    s.write("x");
    for (let i = 0; i < 3; i++) {
      await s.flush();
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(s.stats()).toMatchObject({ queued: 0, dropped: 1, failures: 3 });
    s.stop();
  });
  it("la remise en file respecte la borne de la file", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("down");
    });
    const s = createShipper({ url: "https://c.test/in", fetchImpl: fetchImpl as unknown as typeof fetch, flushMs: 60_000, maxQueue: 3, maxBatch: 3 });
    for (const l of ["1", "2", "3"]) s.write(l);
    const p = s.flush();
    s.write("4");
    s.write("5");
    await p;
    expect(s.stats().queued).toBe(3);
    expect(s.stats().dropped).toBe(2);
    s.stop();
  });
  it("shutdown vide la file sans attendre la reprise, en temps borné", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("HTTP 500"))
      .mockResolvedValue(new Response("", { status: 200 }));
    const s = createShipper({ url: "https://c.test/in", fetchImpl: fetchImpl as unknown as typeof fetch, flushMs: 60_000, backoffMs: 60_000 });
    s.write("a");
    await s.flush();
    expect(s.stats().queued).toBe(1);
    await s.shutdown(1_000);
    expect(s.stats().queued).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it("shutdown rend la main à l'échéance même si le collecteur ne répond pas", async () => {
    const fetchImpl = vi.fn(() => new Promise(() => undefined));
    const s = createShipper({ url: "https://c.test/in", fetchImpl: fetchImpl as unknown as typeof fetch, flushMs: 60_000 });
    s.write("a");
    const t0 = Date.now();
    await s.shutdown(150);
    expect(Date.now() - t0).toBeLessThan(1_000);
  });
  it("borne la file", () => {
    const s = createShipper({ url: "https://c.test/in", fetchImpl: vi.fn() as unknown as typeof fetch, flushMs: 60_000, maxQueue: 3 });
    for (let i = 0; i < 10; i++) s.write(String(i));
    expect(s.stats().queued).toBe(3);
    expect(s.stats().dropped).toBe(7);
    s.stop();
  });
});
