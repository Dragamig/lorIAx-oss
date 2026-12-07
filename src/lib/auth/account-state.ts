import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

/**
 * Contrôles d'état de compte, uniques pour toutes les voies d'authentification
 * (ASVS V6.3.4) : e-mail vérifié, changement de mot de passe forcé, suspension.
 *
 * À appeler APRÈS la vérification du secret (mot de passe, clé) : l'état du
 * compte ne doit jamais être révélé à qui n'a pas prouvé son identité.
 */
export type AccountVia =
  | "credentials"
  | "ldap"
  | "session_refresh"
  | "api_key"
  | "caldav_basic"
  | "caldav_bearer"
  | "ws_token";

export type AccountUnusableReason = "suspended" | "unverified" | "must_reset_password";

export interface AccountState {
  emailVerifiedAt?: Date | null;
  mustResetPassword?: boolean | null;
  suspendedAt?: Date | null;
}

/**
 * Voies interactives : un compte en changement forcé garde une session limitée
 * (le client est redirigé vers le changement de mot de passe). Les voies
 * non interactives n'ont aucune interface pour cela : refus.
 */
const INTERACTIVE: ReadonlySet<AccountVia> = new Set(["credentials", "ldap", "session_refresh"]);

export class AccountUnusableError extends Error {
  constructor(
    readonly reason: AccountUnusableReason,
    readonly via: AccountVia,
  ) {
    super(`Compte inutilisable (${reason}) via ${via}`);
    this.name = "AccountUnusableError";
  }
}

/** Raison du refus, ou null si le compte est utilisable. `undefined` compte comme vérifié (lignes anciennes), `null` non. */
export function checkAccountUsable(
  state: AccountState,
  { via }: { via: AccountVia },
): AccountUnusableReason | null {
  if (state.suspendedAt) return "suspended";
  if (state.emailVerifiedAt === null) return "unverified";
  if (state.mustResetPassword && !INTERACTIVE.has(via)) return "must_reset_password";
  return null;
}

export function assertAccountUsable(state: AccountState, opts: { via: AccountVia }): void {
  const reason = checkAccountUsable(state, opts);
  if (reason) throw new AccountUnusableError(reason, opts.via);
}

/** Relit l'état en base, jamais mémoïsé. Null si le compte n'existe plus (l'appelant décide, fail-closed hors connexion). */
export async function loadAccountState(userId: string): Promise<AccountState | null> {
  const [row] = await db
    .select({
      emailVerifiedAt: users.emailVerifiedAt,
      mustResetPassword: users.mustResetPassword,
      suspendedAt: users.suspendedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}
