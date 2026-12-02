import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseJson } from "./parse-json";

const schema = z.object({ a: z.string() }).strict();
const req = (body: string, headers: Record<string, string> = {}) =>
  new Request("http://x/api", { method: "POST", body, headers });

describe("parseJson", () => {
  it("renvoie les données valides", async () => {
    const r = await parseJson(req('{"a":"x"}'), schema);
    expect(r).toEqual({ ok: true, data: { a: "x" } });
  });
  it("400 sur JSON invalide", async () => {
    const r = await parseJson(req("{"), schema);
    expect(!r.ok && r.response.status).toBe(400);
  });
  it("400 sur champ inconnu, sans écho de la valeur", async () => {
    const r = await parseJson(req('{"a":"x","b":"secret"}'), schema);
    expect(!r.ok && r.response.status).toBe(400);
    if (!r.ok) expect(JSON.stringify(await r.response.json())).not.toContain("secret");
  });
  it("400 sur mauvais type", async () => {
    const r = await parseJson(req('{"a":1}'), schema);
    expect(!r.ok && r.response.status).toBe(400);
  });
  it("413 au-delà de la taille", async () => {
    const r = await parseJson(req('{"a":"xxxxxxxx"}'), schema, { maxBytes: 5 });
    expect(!r.ok && r.response.status).toBe(413);
  });
  it("413 en flux sans Content-Length, sans lire tout le corps", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new TextEncoder().encode("x".repeat(1000)));
        if (pulled > 10_000) controller.close();
      },
    });
    const request = new Request("http://x/api", {
      method: "POST",
      body: stream,
      // @ts-expect-error duplex requis par undici pour un corps en flux
      duplex: "half",
    });
    const r = await parseJson(request, schema, { maxBytes: 5000 });
    expect(!r.ok && r.response.status).toBe(413);
    expect(pulled).toBeLessThan(50);
  });
  it("413 si Content-Length annonce trop, sans lire le corps", async () => {
    const r = await parseJson(req("{}", { "content-length": "999999" }), schema, { maxBytes: 100 });
    expect(!r.ok && r.response.status).toBe(413);
  });
  it("enveloppe v1 : { success:false, error, issues }", async () => {
    const r = await parseJson(req('{"a":1}'), schema, { envelope: "v1" });
    expect(!r.ok).toBe(true);
    if (!r.ok) {
      const body = await r.response.json();
      expect(body.success).toBe(false);
      expect(body.error).toBe("Requête invalide");
      expect(Array.isArray(body.issues)).toBe(true);
    }
  });
});
