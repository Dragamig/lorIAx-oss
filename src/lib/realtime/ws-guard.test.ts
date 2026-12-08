import { afterEach, describe, expect, it } from "vitest";
import {
  checkWsOrigin,
  chatMaxPayload,
  collabMaxPayload,
  chatWsMessageSchema,
  createChatMessageLimiter,
  createUpgradeLimiter,
  wsClientIp,
} from "./ws-guard";

const APP = ["https://app.example.org"];

describe("checkWsOrigin", () => {
  it("accepte l'origine de l'application", () => {
    expect(checkWsOrigin({ headers: { origin: "https://app.example.org" }, appOrigins: APP, production: true }).ok).toBe(true);
  });
  it("accepte l'origine vue derrière le proxy (sous-domaine d'organisation)", () => {
    const r = checkWsOrigin({
      headers: { origin: "https://acme.example.org", host: "acme.example.org", "x-forwarded-proto": "https" },
      appOrigins: APP,
      production: true,
    });
    expect(r.ok).toBe(true);
  });
  it("refuse une origine tierce", () => {
    const r = checkWsOrigin({
      headers: { origin: "https://evil.example", host: "app.example.org" },
      appOrigins: APP,
      production: true,
    });
    expect(r).toEqual({ ok: false, reason: "origin-mismatch" });
  });
  it("refuse l'origine null et l'absence d'origine en production", () => {
    expect(checkWsOrigin({ headers: { origin: "null" }, appOrigins: APP, production: true }).ok).toBe(false);
    expect(checkWsOrigin({ headers: {}, appOrigins: APP, production: true })).toEqual({ ok: false, reason: "no-origin" });
  });
  it("tolère l'absence d'origine hors production", () => {
    expect(checkWsOrigin({ headers: {}, appOrigins: [], production: false }).ok).toBe(true);
  });
});

describe("limites", () => {
  afterEach(() => {
    delete process.env.WS_CHAT_MAX_PAYLOAD_BYTES;
    delete process.env.WS_COLLAB_MAX_PAYLOAD_BYTES;
    delete process.env.WS_UPGRADES_PER_MINUTE;
  });
  it("plafonne la taille des messages, surchargeable", () => {
    expect(chatMaxPayload()).toBe(64 * 1024);
    expect(collabMaxPayload()).toBe(16 * 1024 * 1024);
    process.env.WS_CHAT_MAX_PAYLOAD_BYTES = "1000";
    expect(chatMaxPayload()).toBe(1000);
  });
  it("limite les upgrades par adresse sur une fenêtre", () => {
    process.env.WS_UPGRADES_PER_MINUTE = "2";
    let t = 0;
    const l = createUpgradeLimiter(() => t);
    expect(l.allow("192.0.2.1")).toBe(true);
    expect(l.allow("192.0.2.1")).toBe(true);
    expect(l.allow("192.0.2.1")).toBe(false);
    expect(l.allow("192.0.2.2")).toBe(true);
    t = 60_001;
    expect(l.allow("192.0.2.1")).toBe(true);
  });
  it("limite les messages de chat par connexion et par type", () => {
    const l = createChatMessageLimiter(() => 0);
    for (let i = 0; i < 30; i++) expect(l.allow("c1", "message")).toBe(true);
    expect(l.allow("c1", "message")).toBe(false);
    expect(l.allow("c2", "message")).toBe(true);
    expect(l.allow("c1", "typing")).toBe(true);
    l.release("c1");
    expect(l.allow("c1", "message")).toBe(true);
  });
});

describe("wsClientIp", () => {
  it("lit l'entrée de confiance de x-forwarded-for, repli sur l'adresse de la socket", () => {
    expect(wsClientIp({ "x-forwarded-for": "198.51.100.9, 203.0.113.4" }, "10.0.0.1")).toBe("203.0.113.4");
    expect(wsClientIp({}, "10.0.0.1")).toBe("10.0.0.1");
  });
});

describe("chatWsMessageSchema", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  it("accepte les messages valides", () => {
    expect(chatWsMessageSchema.safeParse({ type: "message", channelId: id, content: "salut" }).success).toBe(true);
    expect(chatWsMessageSchema.safeParse({ type: "auth", token: "abc" }).success).toBe(true);
  });
  it("refuse type inconnu, identifiant invalide et contenu démesuré", () => {
    expect(chatWsMessageSchema.safeParse({ type: "nope" }).success).toBe(false);
    expect(chatWsMessageSchema.safeParse({ type: "typing", channelId: "x" }).success).toBe(false);
    expect(chatWsMessageSchema.safeParse({ type: "message", channelId: id, content: "a".repeat(10_001) }).success).toBe(false);
  });
});
