-- Read-only regression assertions for the current public.api_keys access contract.
-- Safe to run against a Supabase database with psql. This script does not mutate data,
-- grants, policies, schema, or migration history.

DO $api_keys_security_check$
DECLARE
  v_rls_enabled boolean;
  v_policy_count integer;
  v_expected_policy_count integer;
BEGIN
  IF to_regclass('public.api_keys') IS NULL THEN
    RAISE EXCEPTION 'api_keys security check failed: public.api_keys does not exist';
  END IF;

  SELECT c.relrowsecurity
    INTO v_rls_enabled
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'api_keys';

  IF v_rls_enabled IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'api_keys security check failed: RLS must be enabled';
  END IF;

  IF has_table_privilege('anon', 'public.api_keys', 'SELECT')
     OR has_table_privilege('anon', 'public.api_keys', 'INSERT')
     OR has_table_privilege('anon', 'public.api_keys', 'UPDATE')
     OR has_table_privilege('anon', 'public.api_keys', 'DELETE')
     OR has_any_column_privilege('anon', 'public.api_keys', 'SELECT, INSERT, UPDATE') THEN
    RAISE EXCEPTION 'api_keys security check failed: anon has direct table or column privileges';
  END IF;

  IF has_table_privilege('authenticated', 'public.api_keys', 'SELECT')
     OR has_table_privilege('authenticated', 'public.api_keys', 'INSERT')
     OR has_table_privilege('authenticated', 'public.api_keys', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.api_keys', 'DELETE')
     OR has_any_column_privilege('authenticated', 'public.api_keys', 'SELECT, INSERT, UPDATE') THEN
    RAISE EXCEPTION 'api_keys security check failed: authenticated has direct table or column privileges';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.api_keys', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.api_keys', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.api_keys', 'UPDATE')
     OR NOT has_table_privilege('service_role', 'public.api_keys', 'DELETE') THEN
    RAISE EXCEPTION 'api_keys security check failed: service_role must retain CRUD privileges';
  END IF;

  SELECT count(*)
    INTO v_policy_count
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'api_keys';

  IF v_policy_count <> 1 THEN
    RAISE EXCEPTION
      'api_keys security check failed: expected exactly one policy, found %',
      v_policy_count;
  END IF;

  SELECT count(*)
    INTO v_expected_policy_count
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'api_keys'
    AND policyname = 'Developers can read their own API keys'
    AND cmd = 'SELECT'
    AND roles = ARRAY['authenticated']::name[]
    AND permissive = 'PERMISSIVE'
    AND with_check IS NULL
    -- Match only the two reviewed PostgreSQL deparse forms. Fail closed on any
    -- semantic or textual drift; do not strip operators or predicates.
    AND regexp_replace(qual, '[[:space:]]+', ' ', 'g') IN (
      '(auth.uid() = user_id)',
      '(( SELECT auth.uid() AS uid) = user_id)'
    );

  IF v_expected_policy_count <> 1 THEN
    RAISE EXCEPTION
      'api_keys security check failed: expected owner-scoped authenticated SELECT policy was not found';
  END IF;

  RAISE NOTICE 'api_keys security check passed: RLS, no anon/authenticated CRUD grants, service_role CRUD, and owner-scoped SELECT policy.';
END;
$api_keys_security_check$;

