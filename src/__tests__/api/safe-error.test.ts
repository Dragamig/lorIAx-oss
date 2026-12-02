import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ error: vi.fn(), engine: vi.fn() }));
vi.mock("@/lib/logger", () => ({ default: { error: h.error }, logger: { error: h.error } }));
vi.mock("@/lib/ai/cinder/engine", () => ({ handleCinderRequest: h.engine }));

import { NextRequest } from "next/server";
import { safeErrorResponse, classifyMailError } from "@/lib/api/safe-error";
import { POST } from "@/app/api/ai/chat/route";

describe("safeErrorResponse", () => {
  beforeEach(() => h.error.mockClear());

  it("renvoie un message generique et un errorId, sans pile ni message interne", async () => {
    const err = new Error("connect ECONNREFUSED 10.0.0.5:5432");
    const res = safeErrorResponse(err, { context: "test" });
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.errorId).toMatch(/^[0-9a-f-]{8,}$/);
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
    expect(JSON.stringify(body)).not.toContain("stack");
  });

  it("journalise l'erreur complete cote serveur avec le meme id", async () => {
    const err = new Error("secret interne");
    const body = await safeErrorResponse(err, { context: "ctx", status: 502 }).json();
    expect(h.error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(h.error.mock.calls[0]);
    expect(logged).toContain(body.errorId);
    expect(logged).toContain("secret interne");
  });

  it("classifyMailError range les erreurs sans texte brut", () => {
    expect(classifyMailError(Object.assign(new Error("x"), { code: "EAUTH" }))).toBe("auth");
    expect(classifyMailError(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).toBe("connexion");
    expect(classifyMailError(new Error("self signed certificate"))).toBe("tls");
    expect(classifyMailError(new Error("boom"))).toBe("inconnue");
  });
});

describe("POST /api/ai/chat sur exception", () => {
  it("ne renvoie ni pile ni message interne, mais un errorId", async () => {
    h.engine.mockRejectedValue(new Error("db password=hunter2"));
    const res = await POST(new NextRequest("http://localhost/api/ai/chat", { method: "POST" }));
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("at ");
    expect(JSON.parse(text).errorId).toBeTruthy();
  });
});
