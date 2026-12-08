import { describe, it, expect } from "vitest";
import {
  checkWriteOrigin,
  WRITE_ORIGIN_EXEMPT_PREFIXES,
  MULTIPART_UPLOAD_PATTERNS,
} from "./write-origin";

const APP = "https://app.example.com";
const config = { appOrigins: [APP] };

function req(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  base = "http://127.0.0.1:3000",
): Request {
  return new Request(`${base}${path}`, { method, headers });
}

describe("checkWriteOrigin", () => {
  it("laisse passer les méthodes sûres, même cross-site", () => {
    for (const m of ["GET", "HEAD", "OPTIONS"]) {
      const r = checkWriteOrigin(
        req(m, "/api/documents", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }),
        config,
      );
      expect(r.ok).toBe(true);
    }
  });

  it("ne contrôle que /api/*", () => {
    expect(checkWriteOrigin(req("POST", "/fr/login", { origin: "https://evil.example" }), config).ok).toBe(true);
  });

  it("refuse une origine étrangère sur une écriture", () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      const r = checkWriteOrigin(
        req(m, "/api/documents", { origin: "https://evil.example", "content-type": "application/json" }),
        config,
      );
      expect(r.ok).toBe(false);
    }
  });

  it("refuse Origin: null", () => {
    expect(checkWriteOrigin(req("POST", "/api/documents", { origin: "null" }), config).ok).toBe(false);
  });

  it("accepte la même origine que l'application configurée", () => {
    const r = checkWriteOrigin(
      req("POST", "/api/documents", { origin: APP, "content-type": "application/json" }),
      config,
    );
    expect(r.ok).toBe(true);
  });

  it("accepte l'origine de l'hôte transmis par le reverse proxy", () => {
    const r = checkWriteOrigin(
      req("POST", "/api/documents", {
        origin: "https://acme.example.com",
        "x-forwarded-host": "acme.example.com",
        "x-forwarded-proto": "https",
        "content-type": "application/json",
      }),
      config,
    );
    expect(r.ok).toBe(true);
  });

  it("n'accepte pas une origine qui ne correspond ni à la config ni à l'hôte", () => {
    const r = checkWriteOrigin(
      req("POST", "/api/documents", {
        origin: "https://evil.example",
        "x-forwarded-host": "acme.example.com",
        "x-forwarded-proto": "https",
      }),
      config,
    );
    expect(r.ok).toBe(false);
  });

  it("refuse Sec-Fetch-Site: cross-site, même sans Origin", () => {
    const r = checkWriteOrigin(req("POST", "/api/documents", { "sec-fetch-site": "cross-site" }), config);
    expect(r.ok).toBe(false);
  });

  it("accepte same-origin sans Origin", () => {
    const r = checkWriteOrigin(
      req("POST", "/api/documents", { "sec-fetch-site": "same-origin", "content-type": "application/json" }),
      config,
    );
    expect(r.ok).toBe(true);
  });

  it("refuse sans Origin ni Sec-Fetch-Site ni Bearer", () => {
    expect(checkWriteOrigin(req("POST", "/api/documents", { "content-type": "application/json" }), config).ok).toBe(false);
  });

  it("accepte un Bearer lrx_ (clé d'API), même sans Origin ou avec une origine étrangère", () => {
    expect(checkWriteOrigin(req("POST", "/api/documents", { authorization: "Bearer lrx_abc" }), config).ok).toBe(true);
    expect(
      checkWriteOrigin(
        req("POST", "/api/documents", { authorization: "Bearer lrx_abc", origin: "https://evil.example" }),
        config,
      ).ok,
    ).toBe(true);
  });

  it("un Bearer qui n'est pas une clé lrx_ ne dispense pas, hors chemins exemptés", () => {
    expect(checkWriteOrigin(req("POST", "/api/documents", { authorization: "Bearer abc" }), config).ok).toBe(false);
    expect(
      checkWriteOrigin(
        req("POST", "/api/documents", { authorization: "Bearer abc", origin: "https://evil.example" }),
        config,
      ).ok,
    ).toBe(false);
  });

  it("Sec-Fetch-Site same-site sans Origin est refusé, same-origin et none passent", () => {
    const base = { "content-type": "application/json" };
    expect(checkWriteOrigin(req("POST", "/api/documents", { ...base, "sec-fetch-site": "same-site" }), config).ok).toBe(false);
    expect(checkWriteOrigin(req("POST", "/api/documents", { ...base, "sec-fetch-site": "same-origin" }), config).ok).toBe(true);
    expect(checkWriteOrigin(req("POST", "/api/documents", { ...base, "sec-fetch-site": "none" }), config).ok).toBe(true);
  });

  it("un Authorization non Bearer ne dispense pas", () => {
    expect(checkWriteOrigin(req("POST", "/api/documents", { authorization: "Basic abc" }), config).ok).toBe(false);
  });

  it("exempte les webhooks entrants, crons, CalDAV, v1, hooks d'automatismes, NextAuth", () => {
    const evil = { origin: "https://evil.example", "content-type": "text/plain" };
    for (const p of [
      "/api/integrations/tally/webhook",
      "/api/automations/hook/abc123",
      "/api/cron/kb-index",
      "/api/calendar-reminders",
      "/api/caldav/user/cal",
      "/api/internal/sync",
      "/api/auth/callback/credentials",
      "/api/auth/signout",
      "/api/public/views/tok/submit",
      "/api/public/meet/token",
    ]) {
      expect(checkWriteOrigin(req("POST", p, evil), config).ok, p).toBe(true);
    }
  });

  it("v1 : un Bearer lrx_ sans cookie de session passe, sans Origin", () => {
    const h = { authorization: "Bearer lrx_abc", "content-type": "text/plain" };
    expect(checkWriteOrigin(req("POST", "/api/v1/events", h), config).ok).toBe(true);
  });

  it("v1 : cookie de session et origine étrangère = refus", () => {
    const h = { origin: "https://evil.example", "content-type": "text/plain", cookie: "authjs.session-token=x" };
    expect(checkWriteOrigin(req("POST", "/api/v1/events", h), config).ok).toBe(false);
    expect(checkWriteOrigin(req("POST", "/api/v1/webhooks", { origin: "https://evil.example" }), config).ok).toBe(false);
  });

  it("v1 : Bearer lrx_ accompagné d'un cookie de session est contrôlé comme une requête de navigateur", () => {
    const h = { authorization: "Bearer lrx_abc", cookie: "authjs.session-token=x", origin: "https://evil.example" };
    expect(checkWriteOrigin(req("POST", "/api/v1/events", h), config).ok).toBe(false);
  });

  it("v1 : un Bearer qui n'est pas une clé lrx_ ne dispense pas", () => {
    expect(checkWriteOrigin(req("POST", "/api/v1/events", { authorization: "Bearer abc" }), config).ok).toBe(false);
  });

  it("v1 : requête de navigateur légitime (même origine, JSON) passe", () => {
    const h = { origin: APP, "content-type": "application/json", cookie: "authjs.session-token=x" };
    expect(checkWriteOrigin(req("POST", "/api/v1/events", h, APP), config).ok).toBe(true);
  });

  it("les routes /api/auth personnalisées restent contrôlées", () => {
    for (const p of ["/api/auth/force-reset-password", "/api/auth/register", "/api/auth/forgot-password"]) {
      expect(checkWriteOrigin(req("POST", p, { origin: "https://evil.example" }), config).ok, p).toBe(false);
    }
  });

  it("la liste d'exceptions est nommée et exportée", () => {
    expect(WRITE_ORIGIN_EXEMPT_PREFIXES).not.toContain("/api/v1/");
    expect(WRITE_ORIGIN_EXEMPT_PREFIXES).toContain("/api/caldav/");
  });

  it("refuse text/plain sur une écriture authentifiée par cookie", () => {
    const r = checkWriteOrigin(
      req("POST", "/api/documents", { origin: APP, "content-type": "text/plain;charset=UTF-8" }),
      config,
    );
    expect(r.ok).toBe(false);
  });

  it("refuse application/x-www-form-urlencoded et multipart hors upload", () => {
    for (const ct of ["application/x-www-form-urlencoded", "multipart/form-data; boundary=x"]) {
      expect(checkWriteOrigin(req("POST", "/api/documents", { origin: APP, "content-type": ct }), config).ok).toBe(false);
    }
  });

  it("accepte application/json avec charset", () => {
    expect(
      checkWriteOrigin(req("PATCH", "/api/documents/1", { origin: APP, "content-type": "application/json; charset=utf-8" }), config).ok,
    ).toBe(true);
  });

  it("accepte une écriture sans corps ni Content-Type (DELETE)", () => {
    expect(checkWriteOrigin(req("DELETE", "/api/documents/1", { origin: APP }), config).ok).toBe(true);
  });

  it("accepte multipart sur les routes d'upload", () => {
    const h = { origin: APP, "content-type": "multipart/form-data; boundary=x" };
    for (const p of ["/api/media", "/api/attachments", "/api/user/avatar", "/api/media/abc/versions", "/api/voice-notes/abc/audio"]) {
      expect(checkWriteOrigin(req("POST", p, h), config).ok, p).toBe(true);
    }
    expect(MULTIPART_UPLOAD_PATTERNS.length).toBeGreaterThan(5);
  });

  it("refuse text/plain même sur une route d'upload", () => {
    expect(checkWriteOrigin(req("POST", "/api/media", { origin: APP, "content-type": "text/plain" }), config).ok).toBe(false);
  });
});
