-- ============================================================
-- LorIAx : comptes de service PostgreSQL (ASVS V13.2.2)
-- ============================================================
-- Script idempotent, à jouer à la main par le super-utilisateur (le compte
-- POSTGRES_USER, `loriax` par défaut). Il n'est PAS branché sur les migrations
-- drizzle ni sur app-migrate : rejouable sans effet de bord.
--
-- Rôles créés :
--   loriax_migrator  : propriétaire du schéma, DDL (drizzle-kit push, migrations
--                      au démarrage, restauration). Ni SUPERUSER, ni CREATEROLE,
--                      ni CREATEDB.
--   loriax_app       : exécution, DML seul (SELECT, INSERT, UPDATE, DELETE).
--   loriax_backup    : pg_dump, lecture seule (pg_read_all_data, transactions
--                      en lecture seule par défaut).
--   Les colonnes vectorielles des tables d'embeddings (dimension choisie par
--   l'administrateur) sont posées à l'exécution par une connexion dédiée au
--   rôle de migration (src/lib/db/ddl.ts), jamais par loriax_app.
--
-- Usage (depuis le conteneur postgres) :
--   psql -U loriax -d loriax \
--     -v migrator_password="$MIGRATOR_DB_PASSWORD" \
--     -v app_password="$APP_DB_PASSWORD" \
--     -v backup_password="$BACKUP_DB_PASSWORD" \
--     -f service-roles.sql
--
-- À rejouer après une restauration de sauvegarde ou une création de table
-- faite par un autre compte que loriax_migrator : le transfert de propriété
-- et les droits sont recalculés.
-- ============================================================

\set ON_ERROR_STOP on

-- Rôles de connexion : création si absents, mot de passe et attributs
-- réalignés à chaque passage.
SELECT format('CREATE ROLE %I LOGIN', r)
FROM unnest(ARRAY['loriax_migrator', 'loriax_app', 'loriax_backup']) AS r
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r)
\gexec

ALTER ROLE loriax_migrator LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD :'migrator_password';
ALTER ROLE loriax_app LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
ALTER ROLE loriax_backup LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD :'backup_password';
ALTER ROLE loriax_backup SET default_transaction_read_only = on;

GRANT pg_read_all_data TO loriax_backup;

-- Base et schémas
SELECT format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO loriax_app, loriax_backup', current_database())
\gexec
SELECT format('GRANT CONNECT, CREATE, TEMPORARY ON DATABASE %I TO loriax_migrator', current_database())
\gexec

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO loriax_migrator;
GRANT USAGE ON SCHEMA public TO loriax_app, loriax_backup;

-- Schémas annexes (drizzle : journal des migrations ; legacy_archive :
-- tables archivées) : propriété au rôle de migration, lecture pour la
-- sauvegarde.
SELECT format('ALTER SCHEMA %I OWNER TO loriax_migrator', nspname)
FROM pg_namespace
WHERE nspname IN ('drizzle', 'legacy_archive')
\gexec
SELECT format('GRANT USAGE ON SCHEMA %I TO loriax_backup', nspname)
FROM pg_namespace
WHERE nspname IN ('drizzle', 'legacy_archive')
\gexec

-- Transfert de propriété des objets existants vers loriax_migrator (tables,
-- vues, séquences autonomes, types, fonctions), hors objets d'extension
-- (pgvector, pgcrypto, pg_trgm, btree_gist restent au super-utilisateur).
SELECT format(
  'ALTER %s %I.%I OWNER TO loriax_migrator',
  CASE c.relkind
    WHEN 'r' THEN 'TABLE'
    WHEN 'p' THEN 'TABLE'
    WHEN 'v' THEN 'VIEW'
    WHEN 'm' THEN 'MATERIALIZED VIEW'
    WHEN 'S' THEN 'SEQUENCE'
    WHEN 'f' THEN 'FOREIGN TABLE'
  END,
  n.nspname, c.relname)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'drizzle', 'legacy_archive')
  AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
  AND pg_get_userbyid(c.relowner) <> 'loriax_migrator'
  -- Séquences liées à une colonne : elles suivent leur table.
  AND NOT (c.relkind = 'S' AND EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.objid = c.oid AND d.classid = 'pg_class'::regclass
      AND d.deptype IN ('a', 'i')))
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.objid = c.oid AND d.classid = 'pg_class'::regclass AND d.deptype = 'e')
\gexec

SELECT format('ALTER TYPE %I.%I OWNER TO loriax_migrator', n.nspname, t.typname)
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname IN ('public', 'drizzle', 'legacy_archive')
  AND t.typtype IN ('e', 'd', 'c')
  AND (t.typtype <> 'c' OR EXISTS (
    SELECT 1 FROM pg_class c WHERE c.oid = t.typrelid AND c.relkind = 'c'))
  AND pg_get_userbyid(t.typowner) <> 'loriax_migrator'
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.objid = t.oid AND d.classid = 'pg_type'::regclass AND d.deptype = 'e')
\gexec

SELECT format('ALTER %s %s OWNER TO loriax_migrator',
  CASE p.prokind WHEN 'p' THEN 'PROCEDURE' WHEN 'a' THEN 'AGGREGATE' ELSE 'FUNCTION' END,
  p.oid::regprocedure)
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'drizzle', 'legacy_archive')
  AND pg_get_userbyid(p.proowner) <> 'loriax_migrator'
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.objid = p.oid AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e')
\gexec

-- Droits DML de l'application sur l'existant
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO loriax_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO loriax_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO loriax_app;

-- Droits par défaut sur les objets que loriax_migrator créera ensuite
ALTER DEFAULT PRIVILEGES FOR ROLE loriax_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO loriax_app;
ALTER DEFAULT PRIVILEGES FOR ROLE loriax_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO loriax_app;
ALTER DEFAULT PRIVILEGES FOR ROLE loriax_migrator IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO loriax_app;

-- Contrôle final : aucun des trois comptes ne doit être super-utilisateur.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname IN ('loriax_migrator', 'loriax_app', 'loriax_backup')
      AND (rolsuper OR rolcreaterole OR rolcreatedb)
  ) THEN
    RAISE EXCEPTION 'un compte de service a un privilège d''administration';
  END IF;
END $$;
