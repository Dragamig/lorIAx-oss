import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import {
  installDeniedResponseAudit,
  deniedResponseStats,
  resetDeniedResponseStats,
} from "@/lib/log/denied-responses";

const flush = () => new Promise((r) => setTimeout(r, 0));
const hdr = { get: (n: string) => (n === "x-request-id" ? "rid-1" : null) };

describe("journalisation centrale des refus 401/403 (R23)", () => {
  const original = Response.json;
  const audit = vi.fn();
  const readHeaders = vi.fn(async () => hdr);

  beforeAll(() => {
    expect(installDeniedResponseAudit({ audit, readHeaders })).toBe(true);
  });
  afterAll(() => {
    Response.json = original;
    delete (Response as unknown as Record<symbol, unknown>)[Symbol.for("loriax.deniedResponseAudit")];
  });

  it("journalise un 401 et un 403 sans modifier la réponse", async () => {
    audit.mockClear();
    const r401 = Response.json({ error: "Non authentifié" }, { status: 401 });
    const r403 = Response.json({ error: "Accès refusé" }, { status: 403 });
    await flush();
    expect(r401.status).toBe(401);
    expect(await r403.json()).toEqual({ error: "Accès refusé" });
    expect(audit).toHaveBeenCalledWith(401, hdr);
    expect(audit).toHaveBeenCalledWith(403, hdr);
  });

  it("ne journalise ni un 200, ni un 404, ni un 429", async () => {
    audit.mockClear();
    Response.json({ ok: true });
    Response.json({}, { status: 404 });
    Response.json({}, { status: 429 });
    await flush();
    expect(audit).not.toHaveBeenCalled();
  });

  it("est idempotente", () => {
    expect(installDeniedResponseAudit({ audit, readHeaders })).toBe(false);
  });

  it("hors requête (lecture des en-têtes impossible) : réponse intacte, rien d'écrit", async () => {
    audit.mockClear();
    readHeaders.mockRejectedValueOnce(new Error("hors portée"));
    const r = Response.json({}, { status: 401 });
    await flush();
    expect(r.status).toBe(401);
    expect(audit).not.toHaveBeenCalled();
  });

  it("un échec de lecture ou d'écriture est compté et signalé une seule fois par minute", async () => {
    resetDeniedResponseStats();
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      readHeaders.mockRejectedValueOnce(new Error("hors portée"));
      readHeaders.mockRejectedValueOnce(new Error("hors portée"));
      Response.json({}, { status: 401 });
      Response.json({}, { status: 403 });
      await flush();
      expect(deniedResponseStats().failed).toBe(2);
      const lines = write.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("[denied-responses]"));
      expect(lines).toHaveLength(1);
      Response.json({}, { status: 401 });
      await flush();
      expect(deniedResponseStats().audited).toBe(1);
    } finally {
      write.mockRestore();
    }
  });

  it("l'interrupteur désactive l'enveloppe", () => {
    process.env.LOG_DENIED_RESPONSES = "false";
    try {
      const r = Response as unknown as Record<symbol, unknown>;
      const saved = r[Symbol.for("loriax.deniedResponseAudit")];
      delete r[Symbol.for("loriax.deniedResponseAudit")];
      expect(installDeniedResponseAudit({ audit, readHeaders })).toBe(false);
      r[Symbol.for("loriax.deniedResponseAudit")] = saved;
    } finally {
      delete process.env.LOG_DENIED_RESPONSES;
    }
  });
});
