import { pgTable, uuid, varchar, timestamp, index } from "drizzle-orm/pg-core";
import { users } from "./schema";

/**
 * Sessions d'authentification enregistrées côté serveur (ASVS V7.4.1).
 * Le JWT NextAuth reste sans état ; son `sid` pointe sur une ligne de cette
 * table, ce qui permet de révoquer une session précise ou toutes celles d'un
 * compte, et de plafonner la durée absolue depuis `auth_time`.
 */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    authTime: timestamp("auth_time", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    userAgent: varchar("user_agent", { length: 120 }),
  /** Adresse tronquée (IPv4 /24, IPv6 /48) : repère d'appareil, jamais l'adresse complète. */
  ipHint: varchar("ip_hint", { length: 64 }),
  },
  (t) => [index("idx_auth_sessions_user").on(t.userId)],
);
