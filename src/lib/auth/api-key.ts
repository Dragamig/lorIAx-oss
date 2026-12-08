import { createHash, randomBytes } from "crypto";
import { db } from "@/lib/db";
import { apiKeys, users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { checkAccountUsable } from "./account-state";

const KEY_PREFIX = "lrx_";

export const API_KEY_SCOPES = [
  "documents:read",
  "documents:write",
  "spaces:read",
  "spaces:write",
  "search",
  "webhooks",
  "calendars:read",
  "calendars:write",
  "media:read",
  "media:write",
  "databases:read",
  "databases:write",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

/**
 * Generate a new API key.
 * Returns the full key (shown once) and the hash/prefix for storage.
 */
export function generateApiKey(): {
  fullKey: string;
  keyHash: string;
  keyPrefix: string;
} {
  const rawBytes = randomBytes(32);
  const rawKey = rawBytes.toString("base64url");
  const fullKey = `${KEY_PREFIX}${rawKey}`;
  const keyHash = createHash("sha256").update(fullKey).digest("hex");
  const keyPrefix = fullKey.substring(0, KEY_PREFIX.length + 8);

  return { fullKey, keyHash, keyPrefix };
}

/**
 * Hash an API key for lookup.
 */
export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Resolve an API key to a user + scopes.
 * Returns null if the key is invalid, revoked, or expired.
 */
export type ApiKeyFailureReason = "malformed" | "unknown_key" | "revoked" | "expired" | "account_unusable";

/** Rappel de refus : la raison, et le compte propriétaire quand la clé existe. */
export type ApiKeyFailureHandler = (reason: ApiKeyFailureReason, userId: string | null) => void;

export async function resolveApiKey(key: string, onFailure?: ApiKeyFailureHandler): Promise<{
  userId: string;
  email: string;
  name: string;
  globalRole: string; // DB enum retourne string, narrowing fait côté consommateur
  capabilities: string[];
  scopes: ApiKeyScope[];
  keyId: string;
} | null> {
  const fail = (reason: ApiKeyFailureReason, userId: string | null = null): null => {
    try {
      onFailure?.(reason, userId);
    } catch {
      // La journalisation ne doit jamais faire échouer la requête.
    }
    return null;
  };
  if (!key.startsWith(KEY_PREFIX)) return fail("malformed");

  const hash = hashApiKey(key);

  const result = await db
    .select({
      keyId: apiKeys.id,
      userId: apiKeys.userId,
      scopes: apiKeys.scopes,
      revokedAt: apiKeys.revokedAt,
      createdAt: apiKeys.createdAt,
      tokenInvalidatedAt: users.tokenInvalidatedAt,
      expiresAt: apiKeys.expiresAt,
      email: users.email,
      name: users.name,
      globalRole: users.globalRole,
      capabilities: users.capabilities,
      suspendedAt: users.suspendedAt,
      emailVerifiedAt: users.emailVerifiedAt,
      mustResetPassword: users.mustResetPassword,
    })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.userId, users.id))
    .where(eq(apiKeys.keyHash, hash))
    .limit(1);

  if (result.length === 0) return fail("unknown_key");

  const row = result[0];

  // Check revoked
  if (row.revokedAt) return fail("revoked", row.userId);

  // Clé créée avant la dernière invalidation des jetons du compte (changement
  // de mot de passe ou de rôle, révocation des sessions) : refusée.
  if (row.tokenInvalidatedAt && row.createdAt && new Date(row.createdAt) < new Date(row.tokenInvalidatedAt)) {
    return fail("revoked", row.userId);
  }

  // Compte suspendu (V7.4.5), non vérifié ou en changement forcé (V6.3.4) : voie non interactive, refus.
  if (checkAccountUsable(row, { via: "api_key" })) return fail("account_unusable", row.userId);

  // Check expired
  if (row.expiresAt && new Date(row.expiresAt) < new Date()) return fail("expired", row.userId);

  // Update lastUsedAt (non-blocking)
  db.update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.keyId))
    .catch(() => {});

  return {
    userId: row.userId,
    email: row.email,
    name: row.name,
    globalRole: row.globalRole,
    capabilities: (row.capabilities as string[]) ?? [],
    scopes: (row.scopes as ApiKeyScope[]) || [],
    keyId: row.keyId,
  };
}

/**
 * Check if a resolved API key has a required scope.
 */
export function hasScope(
  scopes: ApiKeyScope[],
  required: ApiKeyScope
): boolean {
  return scopes.includes(required);
}
