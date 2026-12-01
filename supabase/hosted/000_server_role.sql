-- Apply before migration 001 on hosted Supabase, which lacks the local setup role.
-- Runtime credentials are provisioned separately; this does not enable login.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pt_market_app') THEN
    CREATE ROLE pt_market_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pt_market_app'
    AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)) THEN
    RAISE EXCEPTION 'Application role has unsafe privileges';
  END IF;
END $$;
