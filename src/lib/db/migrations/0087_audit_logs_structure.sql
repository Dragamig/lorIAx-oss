-- ASVS L2 lot 2, items 32 et R20 (V16.2.1, V16.4.2) : structure de audit_logs et purge de retention.
-- `drizzle-kit push` ajoute les colonnes depuis schema.ts, ce fichier consigne l'equivalent
-- idempotent. Hors journal drizzle. A jouer AVANT le runtime, apres sauvegarde (les colonnes
-- sont nullables : l'ancien runtime continue d'inserer sans elles).

ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS outcome varchar(16);
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS request_id varchar(64);

CREATE INDEX IF NOT EXISTS audit_logs_request_id_idx ON audit_logs (request_id);

-- Purge de retention par une fonction SECURITY DEFINER : une fois le REVOKE DELETE joue sur le
-- role applicatif (voir docs/journalisation.md), la table reste en ajout seul pour l'application
-- et seule cette fonction, appartenant au role de migration, peut supprimer, et uniquement
-- les lignes plus anciennes que le plancher de retention fixe ICI, en base (365 jours).
-- L'argument `retention_days` ne peut qu'allonger la retention : une valeur inferieure est
-- ramenee au plancher, jamais acceptee (un rôle applicatif compromis ne peut pas effacer la
-- piste recente en appelant la fonction avec un delai court). Pour changer le plancher,
-- rejouer ce fichier avec une autre constante, avec le role de migration. Meme sans REVOKE,
-- le code applicatif appelle la fonction en priorite.
CREATE OR REPLACE FUNCTION audit_logs_purge(retention_days integer, batch_size integer DEFAULT 5000)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  min_retention_days CONSTANT integer := 365;
  effective_days integer;
  removed integer;
BEGIN
  effective_days := GREATEST(COALESCE(retention_days, min_retention_days), min_retention_days);
  WITH doomed AS (
    SELECT id FROM audit_logs
     WHERE created_at < now() - make_interval(days => effective_days)
     ORDER BY created_at
     LIMIT GREATEST(1, LEAST(COALESCE(batch_size, 5000), 50000))
       FOR UPDATE SKIP LOCKED
  ), gone AS (
    DELETE FROM audit_logs a USING doomed d WHERE a.id = d.id RETURNING 1
  )
  SELECT count(*) INTO removed FROM gone;
  RETURN removed;
END;
$$;

REVOKE ALL ON FUNCTION audit_logs_purge(integer, integer) FROM PUBLIC;
-- Puis, en production, accorder l'execution au role applicatif (nom propre au deploiement) :
--   GRANT EXECUTE ON FUNCTION audit_logs_purge(integer, integer) TO <role_applicatif>;
--   REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM <role_applicatif>;
-- Le REVOKE UPDATE est sans effet sur la cle etrangere `user_id ... ON DELETE SET NULL` :
-- l'action referentielle s'execute avec les droits du proprietaire de `users`.
