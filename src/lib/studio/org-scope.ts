/**
 * Cloisonnement multi-tenant des modèles de design (ASVS lot 2, I2), pendant de
 * `src/lib/templates/org-scope.ts`. Un modèle n'est visible que dans
 * l'organisation qui le possède (`design_templates.organization_id`) ; un modèle
 * système (`is_system`, livré par l'application) l'est de toutes, en lecture
 * seule. Non rattaché ou organisation non résolue valent refus.
 */
export function isDesignTemplateInOrg(
  template: { organizationId?: string | null; isSystem?: boolean | null },
  orgId: string | null | undefined
): boolean {
  if (!orgId) return false;
  if (template.isSystem === true) return true;
  return !!template.organizationId && template.organizationId === orgId;
}
