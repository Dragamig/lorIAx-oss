/**
 * Backfill idempotent de `templates.organization_id` (ASVS lot 2, R5), équivalent
 * de la migration 0083_templates_organization.
 *
 * `drizzle-kit push` crée la colonne mais ne renseigne pas les lignes existantes ;
 * sans organisation, un modèle devient invisible (fail-closed). Ordre : organisation
 * de l'espace porteur, sinon plus ancienne appartenance du créateur
 * (`organization_members.joined_at`). Ne touche que les lignes NULL et jamais les
 * modèles système. Toute erreur est propagée (aucun silence).
 */
export interface QueryRunner {
  query(sql: string): Promise<{ rowCount: number | null; rows?: Array<Record<string, unknown>> }>;
}

export interface TemplatesOrgBackfillStats {
  fromSpace: number;
  fromCreator: number;
  remainingNull: number;
}

export async function backfillTemplatesOrg(pool: QueryRunner): Promise<TemplatesOrgBackfillStats> {
  const fromSpace = await pool.query(
    `UPDATE templates t
        SET organization_id = s.organization_id
       FROM spaces s
      WHERE t.organization_id IS NULL
        AND NOT t.is_system
        AND t.space_id = s.id`
  );
  const fromCreator = await pool.query(
    `UPDATE templates t
        SET organization_id = om.organization_id
       FROM (
         SELECT DISTINCT ON (user_id) user_id, organization_id
           FROM organization_members
          ORDER BY user_id, joined_at ASC
       ) om
      WHERE t.organization_id IS NULL
        AND NOT t.is_system
        AND om.user_id = t.created_by`
  );
  const remaining = await pool.query(
    `SELECT count(*)::int AS n FROM templates WHERE organization_id IS NULL AND NOT is_system`
  );
  return {
    fromSpace: fromSpace.rowCount ?? 0,
    fromCreator: fromCreator.rowCount ?? 0,
    remainingNull: Number(remaining.rows?.[0]?.n ?? 0),
  };
}
