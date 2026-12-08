import { db } from "@/lib/db";
import { users, spaces } from "@/lib/db/schema";
import { addMemberInTx, addMemberWithinCap, OrgFullError, resolvePlanCap } from "@/lib/org/add-member";
import { eq } from "drizzle-orm";
import slugify from "slugify";
import { initRepository } from "@/lib/git/repository";
import type { LdapUser } from "./ldap";
import { ensurePersonalCalendar } from "@/lib/calendar/auto-provision";
import { getDefaultOrgId } from "@/lib/org/get-org-id";

/** Rattachement automatique refusé : le compte local existe déjà avec ses propres identifiants. */
export class LdapLinkRefusedError extends Error {
  constructor() {
    super("Rattachement LDAP refusé : compte local existant non lié à cet annuaire");
    this.name = "LdapLinkRefusedError";
  }
}

/**
 * Synchronize an LDAP user with the local database.
 * - If found by ldapDn: update name. By email: only a passwordless, unlinked account is linked (V6.8.1)
 * - If not found: create user + personal space
 * Returns the local user record.
 */
export async function syncLdapUser(ldapUser: LdapUser) {
  // Try to find existing user by ldapDn or email
  // Liaison par ldapDn d'abord ; le rattachement par e-mail n'est qu'une première liaison (V6.8.1).
  const email = ldapUser.email.toLowerCase().trim();
  const [byDn] = await db.select().from(users).where(eq(users.ldapDn, ldapUser.dn)).limit(1);
  let existing = byDn;
  if (!existing) {
    const [byEmail] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (byEmail) {
      // Un compte local doté d'un mot de passe, ou déjà lié à un autre DN, ne se rattache jamais
      // automatiquement : un annuaire laxiste permettrait la prise de contrôle du compte.
      if (byEmail.passwordHash || byEmail.ldapDn) {
        throw new LdapLinkRefusedError();
      }
      existing = byEmail;
    }
  }

  if (existing) {
    // Update ldapDn and name if changed
    if (existing.ldapDn !== ldapUser.dn || existing.name !== ldapUser.name) {
      await db
        .update(users)
        .set({
          ldapDn: ldapUser.dn,
          name: ldapUser.name,
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing.id));
    }

    // Garantir l'appartenance à l'org par défaut (rattrapage des comptes LDAP
    // créés avant le cloisonnement multi-tenant).
    const defaultOrgId = await getDefaultOrgId();
    const caught = await addMemberWithinCap({ orgId: defaultOrgId, userId: existing.id, role: "member", keepExistingRole: true });
    if (!caught.ok && caught.reason === "org-full") {
      throw new Error("Le plafond d'utilisateurs de l'organisation est atteint");
    }

    return {
      id: existing.id,
      email: existing.email,
      name: ldapUser.name,
      globalRole: existing.globalRole,
      avatarUrl: existing.avatarUrl,
    };
  }

  // Create new user (no password — LDAP-only)

  // Compte et appartenance dans une même transaction : le plafond d'utilisateurs
  // est contrôlé sous verrou, et un refus ne laisse aucun compte orphelin.
  const orgId = await getDefaultOrgId();
  const planCap = await resolvePlanCap(orgId);
  const newUser = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({
        email,
        name: ldapUser.name,
        passwordHash: null,
        ldapDn: ldapUser.dn,
      })
      .returning();
    if (!created) throw new Error('Failed to create user');
    const added = await addMemberInTx(tx, { orgId, userId: created.id, role: "member", planCap });
    if (!added.ok) throw new OrgFullError();
    return created;
  });

  // Create personal space
  const slug = slugify(ldapUser.name, { lower: true, strict: true });
  const gitRepoPath = `personal/${newUser.id}`;

  await db.insert(spaces).values({
    name: `Espace de ${ldapUser.name}`,
    slug: `personal-${slug}`,
    type: "personal",
    ownerUserId: newUser.id,
    gitRepoPath,
    organizationId: orgId,
  });

  await initRepository(gitRepoPath);

  // Créer le calendrier personnel par défaut
  await ensurePersonalCalendar(newUser.id, ldapUser.name).catch(() => {});

  return {
    id: newUser.id,
    email: newUser.email,
    name: newUser.name,
    globalRole: newUser.globalRole,
    avatarUrl: newUser.avatarUrl,
  };
}
