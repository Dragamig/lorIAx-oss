import type { UIMessage } from "ai";
import { z } from "zod";
import type { CinderBody } from "./types";
import { MESSAGE_MAX_CHARS } from "./history/limits";

export type ParseResult =
  | { ok: true; body: CinderBody }
  | { ok: false; status: 400; message: string };

const fail = (message: string): ParseResult => ({ ok: false, status: 400, message });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function messageText(m: Record<string, unknown>): string {
  const parts = Array.isArray(m.parts) ? (m.parts as { type?: unknown; text?: unknown }[]) : [];
  return parts
    .filter((p) => p && p.type === "text" && typeof p.text === "string")
    .map((p) => p.text as string)
    .join("")
    .replace(/\u0000/g, "")
    .trim();
}

/** Bornes du mode sans état (item 51, V2.2.1) : l'historique vient du client, il est donc contraint. */
export const STATELESS_MAX_MESSAGES = 50;

/**
 * Seul le rôle `user` est accepté depuis le client (le front n'envoie jamais
 * `assistant` : le mode historique ne transmet que le dernier message et le
 * mode sans état de la recherche n'envoie qu'une question). Parts de texte
 * seules : tout `tool-*`, `dynamic-tool` ou `file` forgé est rejeté.
 */
const statelessMessageSchema = z
  .object({
    role: z.literal("user"),
    id: z.string().max(200).optional(),
    content: z.string().max(MESSAGE_MAX_CHARS).optional(),
    parts: z
      .array(z.object({ type: z.literal("text"), text: z.string().max(MESSAGE_MAX_CHARS) }).strict())
      .max(20)
      .optional(),
  })
  .strict()
  .refine((m) => (m.parts?.length ?? 0) > 0 || (m.content?.length ?? 0) > 0, "empty")
  .refine(
    (m) => (m.parts ?? []).reduce((n, p) => n + p.text.length, 0) <= MESSAGE_MAX_CHARS,
    "too long",
  );

const statelessMessagesSchema = z.array(statelessMessageSchema).min(1).max(STATELESS_MAX_MESSAGES);

export function parseCinderBody(raw: unknown): ParseResult {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const hasMessages = Array.isArray(o.messages) && o.messages.length > 0;
  const hasHistoryKey = o.conversationId !== undefined || o.newConversation !== undefined;
  const context = typeof o.context === "string" ? o.context : "";

  if (hasHistoryKey) {
    if (o.messages !== undefined) return fail("Corps de requete invalide");
    const hasId = o.conversationId !== undefined;
    const isNew = o.newConversation !== undefined;
    if (hasId === isNew) return fail("Corps de requete invalide");
    let conversationId: string | null = null;
    if (hasId) {
      if (typeof o.conversationId !== "string" || !UUID_RE.test(o.conversationId)) {
        return fail("Identifiant de conversation invalide");
      }
      conversationId = o.conversationId;
    } else if (o.newConversation !== true) {
      return fail("Corps de requete invalide");
    }
    const m = o.message;
    if (!m || typeof m !== "object" || (m as Record<string, unknown>).role !== "user") {
      return fail("Message invalide");
    }
    const text = messageText(m as Record<string, unknown>);
    if (text.length < 1 || text.length > MESSAGE_MAX_CHARS) return fail("Message invalide");
    return { ok: true, body: { mode: "history", conversationId, text, context } };
  }

  if (!hasMessages) return fail("Messages array required");
  const checked = statelessMessagesSchema.safeParse(o.messages);
  if (!checked.success) return fail("Messages invalides");
  const messages = checked.data.map((m, i) => ({
    id: m.id ?? `m${i}`,
    role: "user" as const,
    parts: m.parts?.length ? m.parts : [{ type: "text" as const, text: m.content ?? "" }],
  })) as UIMessage[];
  return { ok: true, body: { mode: "stateless", messages, context } };
}

/** Text of the last message: legacy `content`, else concatenated text parts. */
export function lastUserText(messages: UIMessage[]): string {
  const last = messages[messages.length - 1] as
    | { content?: string; parts?: { type: string; text?: string }[] }
    | undefined;
  return (
    last?.content ||
    (last?.parts ?? [])
      .filter((p) => p.type === "text")
      .map((p) => p.text ?? "")
      .join("") ||
    ""
  );
}
