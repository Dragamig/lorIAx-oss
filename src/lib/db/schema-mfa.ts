import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  jsonb,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { users } from "./schema";

/**
 * Facteurs d'authentification multifacteur (ASVS V6.3.3).
 *
 * - `totp` : `secret_encrypted` contient le secret base32 chiffré (AES-256-GCM,
 *   clé ENCRYPTION_KEY). `last_used_step` mémorise le dernier pas de 30 s accepté
 *   (anti-rejeu : un même code ne passe jamais deux fois).
 * - `passkey` : `credential` porte {id, publicKey (base64url), counter, transports}.
 *
 * `verified_at` reste nul pendant l'enrôlement : un facteur non vérifié ne
 * compte ni pour la connexion ni pour l'obligation admin.
 */
export const mfaFactors = pgTable(
  "mfa_factors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 16 }).notNull().$type<"totp" | "passkey">(),
    name: varchar("name", { length: 80 }).notNull(),
    secretEncrypted: text("secret_encrypted"),
    lastUsedStep: integer("last_used_step"),
    credential: jsonb("credential"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("idx_mfa_factors_user").on(t.userId)],
);

/** Codes de secours à usage unique, stockés sous forme d'empreinte HMAC. */
export const mfaBackupCodes = pgTable(
  "mfa_backup_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_mfa_backup_codes_user").on(t.userId)],
);

/**
 * Défis WebAuthn à usage unique et courte durée (5 minutes). Un défi est
 * supprimé à sa première lecture, qu'elle réussisse ou non : un rejeu échoue.
 * Un seul défi en cours par compte et par usage (`register` ou `login`).
 */
export const mfaChallenges = pgTable(
  "mfa_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: varchar("purpose", { length: 16 }).notNull().$type<"register" | "login" | "enroll_proof" | "enroll_admin">(),
    challenge: text("challenge").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("idx_mfa_challenges_user").on(t.userId, t.purpose)],
);
