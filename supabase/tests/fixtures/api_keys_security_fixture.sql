-- Disposable PostgreSQL fixture for api_keys_security.sql CI validation.
-- This creates only local test roles/schema/table; never run against Production.

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role BYPASSRLS;
  END IF;
END;
$roles$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $function$
  SELECT NULL::uuid;
$function$;

CREATE TABLE public.api_keys (
  id uuid PRIMARY KEY,
  user_id uuid
);

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.api_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.api_keys TO service_role;

CREATE POLICY "Developers can read their own API keys"
  ON public.api_keys
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);
