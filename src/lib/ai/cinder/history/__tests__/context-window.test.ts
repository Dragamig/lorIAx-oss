import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import { fitHistoryToBudget } from "../context-window";

const msg = (id: string, role: "user" | "assistant", text: string, status?: string): UIMessage => ({
  id,
  role,
  parts: text ? [{ type: "text", text }] : [],
  ...(status ? { metadata: { status } } : {}),
});
const textLen = (m: UIMessage) => m.parts.reduce((n, p) => n + (p.type === "text" ? p.text.length : 0), 0);

describe("fitHistoryToBudget", () => {
  it("sous la borne : tout gardé, index 0", () => {
    const ms = [msg("1", "user", "salut"), msg("2", "assistant", "hello")];
    const r = fitHistoryToBudget(ms, 100);
    expect(r.kept).toHaveLength(2);
    expect(r.firstKeptIndex).toBe(0);
  });
  it("dépassement : retrait par paires, début utilisateur", () => {
    const ms = [
      msg("1", "user", "a".repeat(400)),
      msg("2", "assistant", "b".repeat(400)),
      msg("3", "user", "c".repeat(400)),
      msg("4", "assistant", "d".repeat(400)),
      msg("5", "user", "e".repeat(40)),
    ];
    const r = fitHistoryToBudget(ms, 250);
    expect(r.kept[0].role).toBe("user");
    expect(r.kept.map((m) => m.id)).toEqual(["3", "4", "5"]);
    expect(r.firstKeptIndex).toBe(2);
  });
  it("message unique de 200 000 caractères tronqué à la borne", () => {
    const r = fitHistoryToBudget([msg("1", "user", "x".repeat(200000))], 1000);
    expect(r.kept).toHaveLength(1);
    expect(textLen(r.kept[0])).toBe(4000);
  });
  it("partie outil devenue texte de résumé, aucune partie tool-* en sortie", () => {
    const m = {
      id: "2",
      role: "assistant",
      parts: [
        { type: "tool-query_rows", toolCallId: "t", state: "output-available", input: {}, output: { rows: [1, 2, 3] } },
        { type: "text", text: "voilà" },
      ],
    } as unknown as UIMessage;
    const r = fitHistoryToBudget([msg("1", "user", "q"), m], 1000);
    const parts = r.kept[1].parts;
    expect(parts.every((p) => p.type === "text")).toBe(true);
    expect((parts[0] as { text: string }).text).toBe("[outil query_rows : ok, 3 lignes]");
    expect(JSON.stringify(r.kept)).not.toContain('"rows"');
  });
  it("message interrupted réduit à son texte", () => {
    const m = {
      id: "2",
      role: "assistant",
      metadata: { status: "interrupted" },
      parts: [
        { type: "tool-query_rows", toolCallId: "t", state: "input-available", input: {} },
        { type: "text", text: "début" },
      ],
    } as unknown as UIMessage;
    const r = fitHistoryToBudget([msg("1", "user", "q"), m], 1000);
    expect(r.kept[1].parts).toEqual([{ type: "text", text: "début" }]);
  });
  it("assistant vide retiré", () => {
    const r = fitHistoryToBudget([msg("1", "user", "q"), msg("2", "assistant", ""), msg("3", "user", "r")], 1000);
    expect(r.kept.map((m) => m.id)).toEqual(["1", "3"]);
  });
  it("message error réduit à son texte", () => {
    const m = {
      id: "2",
      role: "assistant",
      metadata: { status: "error" },
      parts: [
        { type: "dynamic-tool", toolName: "x", toolCallId: "t", state: "input-available", input: {} },
        { type: "text", text: "partiel" },
      ],
    } as unknown as UIMessage;
    expect(fitHistoryToBudget([msg("1", "user", "q"), m], 1000).kept[1].parts).toEqual([{ type: "text", text: "partiel" }]);
  });
  it("dynamic-tool résumé sans nombre de lignes quand rien n'est dénombrable", () => {
    const m = {
      id: "2",
      role: "assistant",
      parts: [{ type: "dynamic-tool", toolName: "mcp_x", toolCallId: "t", state: "output-available", input: {}, output: { ok: true } }],
    } as unknown as UIMessage;
    const r = fitHistoryToBudget([msg("1", "user", "q"), m], 1000);
    expect(r.kept[1].parts).toEqual([{ type: "text", text: "[outil mcp_x : ok]" }]);
  });
  it("les messages assistant après le dernier utilisateur comptent et sont tronqués", () => {
    const ms = [msg("1", "user", "q".repeat(100)), msg("2", "assistant", "r".repeat(100000))];
    const r = fitHistoryToBudget(ms, 1000);
    expect(r.kept.map(textLen).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(4000);
    expect(textLen(r.kept[0])).toBe(100);
  });
  it("historique commençant par un message non utilisateur", () => {
    const ms = [msg("1", "assistant", "a".repeat(400)), msg("2", "user", "b".repeat(400)), msg("3", "assistant", "c".repeat(40))];
    const r = fitHistoryToBudget(ms, 150);
    expect(r.kept[0].role).toBe("user");
    expect(r.firstKeptIndex).toBe(1);
  });
  it("sans message utilisateur, la borne s'applique quand même", () => {
    const ms = [msg("1", "assistant", "a".repeat(400)), msg("2", "assistant", "b".repeat(400))];
    const r = fitHistoryToBudget(ms, 120);
    expect(r.kept.map((m) => m.id)).toEqual(["2"]);
    expect(r.firstKeptIndex).toBe(1);
  });
  it("un message utilisateur réduit à un fichier est gardé avec un texte de remplacement", () => {
    const m = {
      id: "1",
      role: "user",
      parts: [{ type: "file", mediaType: "image/png", url: "data:image/png;base64,AAAA", filename: "a.png" }],
    } as unknown as UIMessage;
    const r = fitHistoryToBudget([m], 1000);
    expect(r.kept).toHaveLength(1);
    expect(r.kept[0].parts.every((p) => p.type === "text")).toBe(true);
  });
});
