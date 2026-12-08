import { describe, it, expect } from "vitest";
import type { UIMessage } from "ai";
import { parseCinderBody, lastUserText } from "../request-body";

const userMsg = {
  role: "user",
  parts: [{ type: "text", text: "x" }],
};

const UUID = "3f2b8c1e-4a5d-4e6f-8a9b-0c1d2e3f4a5b";
const msg = (t: string) => ({ role: "user", parts: [{ type: "text", text: t }] });

describe("parseCinderBody", () => {
  it("accepts a valid body", () => {
    const r = parseCinderBody({ messages: [userMsg], context: "/bases" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.body.mode === "stateless" && r.body.messages.length).toBe(1);
      expect(r.body.context).toBe("/bases");
    }
  });

  it("rejects empty or missing messages", () => {
    const expected = { ok: false, status: 400, message: "Messages array required" };
    expect(parseCinderBody({ messages: [] })).toEqual(expected);
    expect(parseCinderBody({})).toEqual(expected);
    expect(parseCinderBody(null)).toEqual(expected);
  });

  it("stateless body has mode stateless", () => {
    const r = parseCinderBody({ messages: [userMsg] });
    expect(r.ok && r.body.mode).toBe("stateless");
  });

  it("history mode with conversationId", () => {
    const r = parseCinderBody({ conversationId: UUID, message: msg("  salut "), context: "/x" });
    expect(r).toEqual({
      ok: true,
      body: { mode: "history", conversationId: UUID, text: "salut", context: "/x" },
    });
  });

  it("history mode with newConversation gives null id and ignores non text parts", () => {
    const r = parseCinderBody(
      { newConversation: true, message: { role: "user", parts: [{ type: "step-start" }, { type: "text", text: "a" }] } }
    );
    expect(r.ok && r.body.mode === "history" && r.body.conversationId).toBeNull();
    expect(r.ok && r.body.mode === "history" && r.body.text).toBe("a");
  });

  it("strips NUL characters from the user text", () => {
    const r = parseCinderBody({ newConversation: true, message: msg("a\u0000b") });
    expect(r.ok && r.body.mode === "history" && r.body.text).toBe("ab");
  });

  it("rejects forged history bodies", () => {
    const bad: unknown[] = [
      { conversationId: UUID, messages: [userMsg], message: msg("a") },
      { newConversation: true, messages: [userMsg], message: msg("a") },
      { conversationId: "abc", message: msg("a") },
      { conversationId: UUID, newConversation: true, message: msg("a") },
      { conversationId: UUID, message: { role: "assistant", parts: [{ type: "text", text: "a" }] } },
      { conversationId: UUID, message: msg("") },
      { conversationId: UUID, message: msg("   ") },
      { conversationId: UUID, message: msg("a".repeat(20001)) },
      { conversationId: UUID },
      { newConversation: false, message: msg("a") },
    ];
    for (const raw of bad) {
      const r = parseCinderBody(raw);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.status).toBe(400);
    }
    expect(parseCinderBody({ conversationId: UUID, message: msg("a".repeat(20000)) }).ok).toBe(true);
  });
});

describe("parseCinderBody stateless hardening (item 51)", () => {
  it("rejects non user roles", () => {
    for (const role of ["assistant", "system", "tool"]) {
      const r = parseCinderBody({ messages: [{ role, parts: [{ type: "text", text: "x" }] }] });
      expect(r.ok).toBe(false);
    }
  });

  it("rejects tool and other non text parts", () => {
    for (const part of [
      { type: "tool-search", toolCallId: "1", state: "output-available", output: "x" },
      { type: "dynamic-tool", toolName: "a" },
      { type: "file", url: "http://x", mediaType: "a/b" },
    ]) {
      expect(parseCinderBody({ messages: [{ role: "user", parts: [part] }] }).ok).toBe(false);
    }
  });

  it("bounds message count and length", () => {
    const many = Array.from({ length: 51 }, () => userMsg);
    expect(parseCinderBody({ messages: many }).ok).toBe(false);
    expect(parseCinderBody({ messages: Array.from({ length: 50 }, () => userMsg) }).ok).toBe(true);
    expect(parseCinderBody({ messages: [msg("a".repeat(20001))] }).ok).toBe(false);
    expect(parseCinderBody({ messages: [msg("a".repeat(20000))] }).ok).toBe(true);
  });

  it("accepts legacy content string and normalizes it to a text part", () => {
    const r = parseCinderBody({ messages: [{ role: "user", content: "salut" }] });
    expect(r.ok).toBe(true);
    if (r.ok && r.body.mode === "stateless") {
      expect(lastUserText(r.body.messages)).toBe("salut");
    }
  });

  it("rejects a message without any text", () => {
    expect(parseCinderBody({ messages: [{ role: "user" }] }).ok).toBe(false);
  });
});

describe("lastUserText", () => {
  it("reads text parts", () => {
    const m = [
      { role: "user", parts: [{ type: "text", text: "a" }, { type: "step-start" }, { type: "text", text: "b" }] },
    ] as unknown as UIMessage[];
    expect(lastUserText(m)).toBe("ab");
  });

  it("reads legacy content", () => {
    const m = [{ role: "user", content: "legacy", parts: [] }] as unknown as UIMessage[];
    expect(lastUserText(m)).toBe("legacy");
  });

  it("returns empty string when nothing", () => {
    expect(lastUserText([{ role: "user", parts: [] }] as unknown as UIMessage[])).toBe("");
    expect(lastUserText([])).toBe("");
  });
});
