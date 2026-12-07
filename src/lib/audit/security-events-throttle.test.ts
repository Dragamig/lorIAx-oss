/**
 * C6 : le journal de sécurité ne peut pas être inondé par un client anonyme.
 * Les événements répétables sont plafonnés par clé (type + adresse) sur une
 * fenêtre, le surplus est agrégé dans le premier événement de la fenêtre suivante.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const auditLog = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit/log", () => ({ auditLog }));

import {
  auditSecurity,
  SECURITY_EVENT_WINDOW_MS,
  SECURITY_EVENT_MAX_PER_WINDOW,
  SECURITY_EVENT_GLOBAL_MAX_PER_WINDOW,
  SECURITY_EVENT_MAX_KEYS,
  SECURITY_EVENT_PREFIX_MAX_PER_WINDOW,
  addressPrefix,
  __resetSecurityEventThrottleForTests,
} from "@/lib/audit/security-events";

const req = (ip: string) => new Request("http://x/", { headers: { "x-forwarded-for": ip } });

beforeEach(() => {
  auditLog.mockClear();
  __resetSecurityEventThrottleForTests();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("plafond du journal de sécurité", () => {
  it("n'écrit pas plus que le plafond d'échecs de connexion par adresse et par fenêtre", () => {
    for (let i = 0; i < 500; i++) auditSecurity("login_failed", { result: "failure", request: req("198.51.100.9") });
    expect(auditLog).toHaveBeenCalledTimes(SECURITY_EVENT_MAX_PER_WINDOW);
  });

  it("une autre adresse garde son propre plafond", () => {
    for (let i = 0; i < 50; i++) auditSecurity("login_failed", { result: "failure", request: req("198.51.100.9") });
    auditSecurity("login_failed", { result: "failure", request: req("198.51.100.10") });
    expect(auditLog).toHaveBeenCalledTimes(SECURITY_EVENT_MAX_PER_WINDOW + 1);
  });

  it("la fenêtre suivante porte le nombre d'événements supprimés", () => {
    for (let i = 0; i < 20; i++) auditSecurity("access_denied", { result: "denied", request: req("198.51.100.9") });
    vi.advanceTimersByTime(SECURITY_EVENT_WINDOW_MS + 1);
    auditLog.mockClear();
    auditSecurity("access_denied", { result: "denied", request: req("198.51.100.9") });
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(auditLog.mock.calls[0][2]).toMatchObject({ suppressedInPreviousWindow: 20 - SECURITY_EVENT_MAX_PER_WINDOW });
  });

  it("ne limite jamais les événements rares et sensibles (changement de rôle)", () => {
    for (let i = 0; i < 50; i++) auditSecurity("role_changed", { result: "success", userId: "a" });
    expect(auditLog).toHaveBeenCalledTimes(50);
  });

  it("plafond global par type : des adresses qui tournent n'inondent pas le journal", () => {
    for (let i = 0; i < SECURITY_EVENT_GLOBAL_MAX_PER_WINDOW * 3; i++) {
      auditSecurity("login_failed", { result: "failure", request: req(`2001:db8:${i.toString(16)}::1`) });
    }
    expect(auditLog).toHaveBeenCalledTimes(SECURITY_EVENT_GLOBAL_MAX_PER_WINDOW);
  });

  it("table pleine : n'efface pas les compteurs en cours, la saturation ne remet rien à zéro", () => {
    // Remplit la table avec des clés distinctes d'un autre type (plafond global distinct).
    for (let i = 0; i < SECURITY_EVENT_MAX_KEYS; i++) {
      auditSecurity("mfa_failed", { result: "failure", userId: `u${i}` });
    }
    auditLog.mockClear();
    // Un attaquant sature son propre plafond par clé, puis la table déborde.
    for (let i = 0; i < SECURITY_EVENT_MAX_PER_WINDOW + 1; i++) {
      auditSecurity("mfa_failed", { result: "failure", userId: "u0" });
    }
    auditSecurity("mfa_failed", { result: "failure", userId: "nouvelle-cle" });
    auditLog.mockClear();
    auditSecurity("mfa_failed", { result: "failure", userId: "u0" });
    expect(auditLog).not.toHaveBeenCalled();
  });

  it("les entrées expirées sont évincées pour faire de la place", () => {
    for (let i = 0; i < SECURITY_EVENT_MAX_KEYS; i++) {
      auditSecurity("mfa_failed", { result: "failure", userId: `u${i}` });
    }
    vi.advanceTimersByTime(SECURITY_EVENT_WINDOW_MS + 1);
    auditLog.mockClear();
    auditSecurity("mfa_failed", { result: "failure", userId: "frais" });
    expect(auditLog).toHaveBeenCalledTimes(1);
  });

  it("éviction LRU : la table reste bornée et le compteur d'une clé active survit à la saturation", () => {
    auditSecurity("mfa_failed", { result: "failure", userId: "actif" });
    for (let i = 0; i < SECURITY_EVENT_MAX_PER_WINDOW; i++) auditSecurity("mfa_failed", { result: "failure", userId: "actif" });
    for (let i = 0; i < SECURITY_EVENT_MAX_KEYS * 2; i++) {
      auditSecurity("mfa_failed", { result: "failure", userId: `autre${i}` });
      if (i % 100 === 0) auditSecurity("mfa_failed", { result: "failure", userId: "actif" });
    }
    auditLog.mockClear();
    auditSecurity("mfa_failed", { result: "failure", userId: "actif" });
    expect(auditLog).not.toHaveBeenCalled();
  });

  it("plafond par préfixe /24 : la rotation d'adresses d'un même bloc est bornée", () => {
    for (let i = 1; i <= 250; i++) auditSecurity("login_failed", { result: "failure", request: req(`203.0.113.${i}`) });
    expect(auditLog).toHaveBeenCalledTimes(SECURITY_EVENT_PREFIX_MAX_PER_WINDOW);
    auditSecurity("login_failed", { result: "failure", request: req("198.51.100.1") });
    expect(auditLog).toHaveBeenCalledTimes(SECURITY_EVENT_PREFIX_MAX_PER_WINDOW + 1);
  });

  it("plafond par préfixe /64 en IPv6", () => {
    for (let i = 1; i <= 120; i++) auditSecurity("login_failed", { result: "failure", request: req(`2001:db8:1:2::${i.toString(16)}`) });
    expect(auditLog).toHaveBeenCalledTimes(SECURITY_EVENT_PREFIX_MAX_PER_WINDOW);
  });

  it("addressPrefix agrège en /24 et /64 et rejette le reste", () => {
    expect(addressPrefix("203.0.113.77")).toBe("203.0.113.0/24");
    expect(addressPrefix("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(addressPrefix("2001:db8:1:2::1"));
    expect(addressPrefix("2001:db8:1:3::1")).not.toBe(addressPrefix("2001:db8:1:2::1"));
    expect(addressPrefix("n'importe quoi")).toBeNull();
    expect(addressPrefix(undefined)).toBeNull();
  });
});
