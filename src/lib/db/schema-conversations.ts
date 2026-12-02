import { pgTable, uuid, varchar, jsonb, timestamp, bigint, index } from "drizzle-orm/pg-core";
import { users } from "./schema";
import { organizations } from "./schema-org";

export type AiMessageStatus = "complete" | "interrupted" | "error";

/** Conversation Cinder d'un utilisateur dans une organisation (historique). */
export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 120 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ai_conversations_org_user_last").on(t.orgId, t.userId, t.lastMessageAt),
    index("idx_ai_conversations_user").on(t.userId),
  ],
);

/** Message d'une conversation ; `parts` = parties AI SDK, `seq` fixe l'ordre. */
export const aiConversationMessages = pgTable(
  "ai_conversation_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    role: varchar("role", { length: 16 }).$type<"user" | "assistant">().notNull(),
    parts: jsonb("parts").notNull(),
    status: varchar("status", { length: 16 }).$type<AiMessageStatus>().notNull().default("complete"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ai_conversation_messages_conv_seq").on(t.conversationId, t.seq)],
);

export type AiConversationRow = typeof aiConversations.$inferSelect;
export type AiConversationMessageRow = typeof aiConversationMessages.$inferSelect;
