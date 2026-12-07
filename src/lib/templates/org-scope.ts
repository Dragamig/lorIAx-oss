/**
 * Cloisonnement multi-tenant des modèles DB (ASVS lot 2, R5).
 *
 * Un modèle n'est visible que dans l'organisation qui le possède
 * (`templates.organization_id`). `is_global` ne signifie plus « toute
 * l'instance » mais « toute l'organisation propriétaire ». Un modèle non
 * rattaché (organization_id NULL) ou une organisation non résolue valent refus.
 *
 * Exception : un modèle système (`is_system`, posé uniquement par le seed) est
 * visible de toutes les organisations, en lecture seule (voir `isSystemTemplate`).
 */
export interface TemplateScopeRow {
  organizationId: string | null;
  isGlobal: boolean;
  spaceId: string | null;
  isSystem?: boolean;
}

/** Modèle fourni par le seed. Strict : un champ absent vaut « non système » (fail-closed). */
export function isSystemTemplate(template: { isSystem?: boolean | null }): boolean {
  return template.isSystem === true;
}

export function isTemplateInOrg(
  template: Pick<TemplateScopeRow, "organizationId" | "isSystem">,
  orgId: string | null
): boolean {
  if (!orgId) return false;
  if (isSystemTemplate(template)) return true;
  return !!template.organizationId && template.organizationId === orgId;
}
