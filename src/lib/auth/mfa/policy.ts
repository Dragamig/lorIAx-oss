/** Rôles globaux dont la MFA est obligatoire (ASVS V6.3.3). */
const MFA_REQUIRED_ROLES = new Set(["admin", "super_admin"]);

/** Vrai quand le compte doit s'enrôler avant d'accéder à l'application. */
export function mfaEnrollmentRequired(
  globalRole: string | null | undefined,
  hasVerifiedFactor: boolean,
): boolean {
  return !!globalRole && MFA_REQUIRED_ROLES.has(globalRole) && !hasVerifiedFactor;
}

export const isMfaRequiredRole = (globalRole: string | null | undefined): boolean =>
  !!globalRole && MFA_REQUIRED_ROLES.has(globalRole);
