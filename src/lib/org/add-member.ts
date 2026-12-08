import { and, count, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { organizationMembers, organizations } from "@/lib/db/schema-org";
import { getHooks } from "@/lib/modules/hooks";

export type AddMemberResult = { ok: true } | { ok: false; reason: "org-full" | "org-not-found" };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Levée par un appelant pour annuler sa transaction quand l'organisation est pleine. */
export class OrgFullError extends Error {
  constructor() {
    super("Le plafond d'utilisateurs de l'organisation est atteint");
    this.name = "OrgFullError";
  }
}

/**
 * Plafond effectif d'utilisateurs : le plus strict entre la colonne
 * `organizations.max_users` et le plafond du plan effectif (crochet d'usage).
 * `null` : sans plafond.
 */
function effectiveCap(planCap: number | null, columnCap: number | null): number | null {
  const plan = planCap;
  if (columnCap === null) return plan;
  if (plan === null) return columnCap;
  return Math.min(columnCap, plan);
}

/**
 * Plafond du plan effectif (crochet d'usage). Lit la base par le pool global et
 * peut écrire (rétrogradation d'un plan échu) : à appeler AVANT d'ouvrir la
 * transaction d'ajout, jamais pendant que le verrou de l'organisation ou une
 * connexion du pool est tenu (interblocage du pool).
 */
export async function resolvePlanCap(orgId: string): Promise<number | null> {
  return (await getHooks().usage.checkUsersLimit(orgId)).max;
}

/**
 * Ajoute (ou met à jour le rôle d') un membre dans la transaction de
 * l'appelant, sans dépasser le plafond (ASVS 5.0 L2, item 40). Le contrôle et
 * l'insertion se font sous `SELECT ... FOR UPDATE` sur la ligne de
 * l'organisation : deux ajouts simultanés sont sérialisés et le second voit le
 * premier. Voie unique pour toutes les créations de compte rattachées à une
 * organisation (invitation, admin/users, inscription, LDAP). Un membre déjà
 * présent ne consomme pas de place : le changement de rôle reste possible.
 */
export async function addMemberInTx(
  tx: Tx,
  a: {
    orgId: string;
    userId: string;
    role: "owner" | "admin" | "member";
    /** Plafond du plan, résolu par `resolvePlanCap` avant la transaction. */
    planCap: number | null;
    /** Ne jamais modifier le rôle d'une adhésion existante (création seulement). */
    keepExistingRole?: boolean;
  },
): Promise<AddMemberResult> {
  // Une attente de verrou ne doit pas bloquer indéfiniment une connexion du pool.
  await tx.execute(sql`SET LOCAL lock_timeout = '10s'`);
  const [org] = await tx
    .select({ maxUsers: organizations.maxUsers })
    .from(organizations)
    .where(eq(organizations.id, a.orgId))
    .for("update");
  if (!org) return { ok: false, reason: "org-not-found" };

  const [already] = await tx
    .select({ userId: organizationMembers.userId })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.organizationId, a.orgId), eq(organizationMembers.userId, a.userId)))
    .limit(1);

  if (!already) {
    const cap = effectiveCap(a.planCap, org.maxUsers);
    if (cap !== null) {
      const [{ n }] = await tx
        .select({ n: count() })
        .from(organizationMembers)
        .where(eq(organizationMembers.organizationId, a.orgId));
      if (n >= cap) return { ok: false, reason: "org-full" };
    }
  }

  const insert = tx
    .insert(organizationMembers)
    .values({ organizationId: a.orgId, userId: a.userId, role: a.role });
  if (a.keepExistingRole) {
    await insert.onConflictDoNothing();
  } else {
    await insert.onConflictDoUpdate({
      target: [organizationMembers.organizationId, organizationMembers.userId],
      set: { role: a.role },
    });
  }
  return { ok: true };
}

/** Variante autonome : ouvre sa propre transaction. */
export async function addMemberWithinCap(a: {
  orgId: string;
  userId: string;
  role: "owner" | "admin" | "member";
  keepExistingRole?: boolean;
}): Promise<AddMemberResult> {
  const planCap = await resolvePlanCap(a.orgId);
  return db.transaction((tx) => addMemberInTx(tx, { ...a, planCap }));
}

/** Lecture sans verrou : l'organisation a-t-elle encore une place ? Sert à éviter de créer un compte voué au refus. */
export async function orgHasRoom(orgId: string): Promise<boolean> {
  const [org] = await db
    .select({ maxUsers: organizations.maxUsers })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) return true;
  const cap = effectiveCap(await resolvePlanCap(orgId), org.maxUsers);
  if (cap === null) return true;
  const [{ n }] = await db
    .select({ n: count() })
    .from(organizationMembers)
    .where(eq(organizationMembers.organizationId, orgId));
  return n < cap;
}
