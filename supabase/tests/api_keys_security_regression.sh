#!/usr/bin/env bash
# Emit SQL for a disposable PostgreSQL fixture ONLY. Never pipe to Production.
# Each mutation is rolled back; the assertion is loaded from its canonical file.
set -euo pipefail
if [[ "${1:-}" != "--disposable-fixture" ]]; then
  echo "Explicit --disposable-fixture acknowledgement required" >&2
  exit 1
fi
cd -- "$(dirname -- "$0")"
cat <<'SQL'
BEGIN;
DO $regression$
DECLARE
  assertion_sql text := $assertion$
SQL
cat api_keys_security.sql
cat <<'SQL'
$assertion$;
  policy text := '"Developers can read their own API keys" ON public.api_keys';
  test_case record;
  accepted boolean;
BEGIN
  FOR test_case IN
    SELECT * FROM (VALUES
      ('valid scalar subselect', '', true),
      ('valid direct equality', 'ALTER POLICY ' || policy || ' USING (auth.uid() = user_id)', true),
      ('owner OR true', 'ALTER POLICY ' || policy || ' USING (auth.uid() = user_id OR true)', false),
      ('wrong inequality', 'ALTER POLICY ' || policy || ' USING (auth.uid() <> user_id)', false),
      ('always false', 'ALTER POLICY ' || policy || ' USING (auth.uid() = user_id AND false)', false),
      ('extra anon role', 'ALTER POLICY ' || policy || ' TO authenticated, anon', false),
      ('wrong role', 'ALTER POLICY ' || policy || ' TO anon', false),
      ('additional policy', 'CREATE POLICY unexpected ON public.api_keys FOR SELECT TO authenticated USING (true)', false),
      ('missing policy', 'DROP POLICY ' || policy, false),
      ('RLS disabled', 'ALTER TABLE public.api_keys DISABLE ROW LEVEL SECURITY', false),
      ('direct table grant', 'GRANT SELECT ON public.api_keys TO authenticated', false),
      ('column SELECT grant', 'GRANT SELECT (user_id) ON public.api_keys TO authenticated', false),
      ('column INSERT grant', 'GRANT INSERT (user_id) ON public.api_keys TO anon', false),
      ('column UPDATE grant', 'GRANT UPDATE (user_id) ON public.api_keys TO authenticated', false),
      ('column PUBLIC grant', 'GRANT SELECT (id) ON public.api_keys TO PUBLIC', false),
      ('inherited table grant', 'CREATE ROLE drift_group; GRANT SELECT ON public.api_keys TO drift_group; GRANT drift_group TO authenticated', false),
      ('service role missing CRUD', 'REVOKE DELETE ON public.api_keys FROM service_role', false),
      ('restrictive not permissive', 'DROP POLICY ' || policy || '; CREATE POLICY ' || policy || ' AS RESTRICTIVE FOR SELECT TO authenticated USING (auth.uid() = user_id)', false)
    ) AS cases(label, mutation, expected)
  LOOP
    accepted := true;
    BEGIN
      -- Do not catch mutation/setup errors as assertion failures.
      IF test_case.mutation <> '' THEN
        EXECUTE test_case.mutation;
      END IF;
      BEGIN
        EXECUTE assertion_sql;
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'api_keys security check failed:%' THEN
          RAISE;
        END IF;
        accepted := false;
      END;
      IF accepted IS DISTINCT FROM test_case.expected THEN
        RAISE EXCEPTION 'Regression failed: % (expected accepted=%, got %)',
          test_case.label, test_case.expected, accepted;
      END IF;
      -- Roll back the mutation even for successful assertions.
      RAISE SQLSTATE 'Z0001' USING MESSAGE = 'rollback regression case';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN
      IF SQLERRM <> 'rollback regression case' THEN
        RAISE;
      END IF;
    END;
    RAISE NOTICE 'PASS: %', test_case.label;
  END LOOP;
  EXECUTE assertion_sql;
  RAISE NOTICE 'All 18 API-key security regression cases passed';
END;
$regression$;
ROLLBACK;
SQL
