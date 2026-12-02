# API-key RLS and grants reconciliation

**Status:** Decision recorded; read-only regression check added  
**Scope:** `public.api_keys`, migration history version `20261005101827`, checked-in source, and the current Production catalog  
**Decision:** Keep API-key CRUD behind the authenticated `developer-api-keys` Edge Function using the server-side service-role client. Do not grant direct table privileges to `anon` or `authenticated`, and do not recreate the three historical write policies without a separately reviewed architecture change.

## Evidence

The three representations are not identical:

| Evidence | Observed state |
| --- | --- |
| Production migration-history row `20261005101827 link_api_keys_to_developer_users` | Records four owner-scoped policies: SELECT, INSERT, UPDATE, DELETE |
| Checked-in source `supabase/migrations/20261005120000_link_api_keys_to_developer_users.sql` | Adds `user_id`, index, and only the owner-scoped SELECT policy |
| Current Production `pg_policies` | Only `Developers can read their own API keys` (SELECT to `authenticated`, predicate `auth.uid() = user_id`) |

A fresh read-only Production catalog query on 2026-12-02 confirmed:

- RLS is enabled on `public.api_keys`.
- `anon`: no SELECT, INSERT, UPDATE, or DELETE table privileges.
- `authenticated`: no SELECT, INSERT, UPDATE, or DELETE table privileges.
- `service_role`: SELECT, INSERT, UPDATE, and DELETE privileges are present.
- The only live policy is the authenticated owner-scoped SELECT policy.

## Security decision

PostgreSQL checks table privileges before applying RLS policies. The SELECT policy does not grant table access by itself. Because `anon` and `authenticated` have no direct table privileges, the missing historical INSERT/UPDATE/DELETE policies are not needed by the current application path.

The Edge Function verifies the caller with Supabase Auth, derives `user_id` from that verified identity, and uses the service-role client for CRUD with explicit owner filters. This is the intended authorization boundary for the current design.

Therefore:

1. Preserve the current no-direct-grants model for `anon` and `authenticated`.
2. Do not add the three missing policies merely to make the live schema match the historical migration statement.
3. Do not edit or replay the already-applied migration, and do not rewrite migration history.
4. If direct authenticated table access is ever required, treat it as a separate architecture/security decision: design least-privilege grants and RLS policies together, review UPDATE `USING` + `WITH CHECK`, and add cross-user tests before approval.

## Regression check

Run the read-only assertion script against the intended Supabase database:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/api_keys_security.sql
```

The script fails if the table is missing, RLS is disabled, either public client role has any direct CRUD privilege (including inherited privileges), `service_role` lacks CRUD privileges, or the live policy set differs from the one-policy owner-scoped SELECT contract.

The script performs catalog reads only. It contains no DDL, DML, grants, policy changes, or migration-history writes.

## Validation boundary

The assertion script was executed successfully against the current Production database on 2026-12-02 using a read-only DO block; it completed without raising an assertion. The individual privilege and policy catalog queries were also inspected separately. A GitHub Actions job now runs the same assertion against a disposable PostgreSQL 17 service fixture on pull requests and pushes to main when the relevant paths change. That CI fixture validates the assertion script and expected contract; it does not connect to or prove the live Production schema. The SQL file remains a manual release-check script for a real Supabase target. No paid Supabase branch was created.

This is an executable database-level drift check, not proof that a future deployment or out-of-band change cannot occur. Run it during release review and after any API-key privilege/policy migration.

## References

- `supabase/migrations/20261005020000_create_public_api_keys.sql`
- `supabase/migrations/20261005120000_link_api_keys_to_developer_users.sql`
- `docs/architecture/api-key-security-and-deployment-drift-audit.md`
- [Supabase Row Level Security documentation](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase API security documentation](https://supabase.com/docs/guides/api/securing-your-api)
