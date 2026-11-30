# API-key security and deployment drift audit

**Status:** Read-only audit; no production changes were made  
**Scope:** `public.api_keys`, migration history/source, `developer-api-keys` Edge Function, and client API-key management integration  
**Environment:** Supabase Production and GitHub `main`

## Executive summary

The current API-key CRUD design is **Edge Function + verified Supabase user JWT + service-role database access**. The deployed function derives the owner from `auth.getUser()` and scopes list, usage, create, revoke, and rotate operations to that authenticated user's ID. The browser client does not need direct table grants.

Two kinds of drift need follow-up:

1. The applied Production migration-history entry `20261005101827 link_api_keys_to_developer_users` contains four user-scoped RLS policies (SELECT/INSERT/UPDATE/DELETE), while the checked-in migration source and live `pg_policies` contain only the SELECT policy.
2. The deployed `developer-api-keys` Edge Function is Active version 3 and is older than GitHub `main`. The frontend submits configurable allowed origins, rate limit, and daily/monthly quotas, but Production version 3 does not persist or return those settings. Its create path uses a fixed rate limit of 60; rotation does not copy the newer settings.

No migrations were replayed, no grants/policies/functions/data were changed, and no Edge Function was deployed.

## 1. API-key table access and RLS

Production `public.api_keys`:

- RLS is enabled.
- `anon` has no SELECT/INSERT/UPDATE/DELETE table privileges.
- `authenticated` has no SELECT/INSERT/UPDATE/DELETE table privileges.
- `service_role` has SELECT/INSERT/UPDATE/DELETE privileges and uses the expected service-role bypass behavior.
- The only live RLS policy is `Developers can read their own API keys`, for SELECT to `authenticated`, with `auth.uid() = user_id`.

The original table migration revokes all table privileges from `anon` and `authenticated`. Therefore, the live SELECT policy does not grant direct table access by itself: PostgreSQL grants are checked before RLS policies. The intended CRUD path is the authenticated Edge Function, not direct PostgREST table access.

### Migration-history/source mismatch

Production migration-history row `20261005101827 link_api_keys_to_developer_users` records creation of four policies:

- `Developers can read their own API keys` (SELECT)
- `Developers can insert their own API keys` (INSERT)
- `Developers can update their own API keys` (UPDATE)
- `Developers can delete their own API keys` (DELETE)

The GitHub migration file `supabase/migrations/20261005120000_link_api_keys_to_developer_users.sql` contains only the `user_id` column/index and SELECT policy. Production live schema also contains only SELECT.

This is a real difference between the recorded applied SQL and the checked-in source/live schema. Because authenticated has no table grants, the missing three policies do not currently block the intended Edge Function CRUD flow. Do **not** blindly add INSERT/UPDATE/DELETE policies or grant direct table access merely to make the artifacts look consistent. Treat applied migration history as immutable; resolve through a new, explicit forward-only decision if source documentation/reconciliation needs correction.

## 2. Edge Function authorization and CRUD flow

The deployed `developer-api-keys` function is Active version 3 with `verify_jwt=true`. The code also calls `auth.getUser()` to validate the caller and derives `user_id` from that verified identity.

Observed ownership protections:

- List: filters API-key rows by authenticated `user_id`.
- Usage: first obtains that user's key IDs, then reads request logs only for those IDs.
- Create: assigns `user_id` from the verified user; does not trust a client-supplied owner ID.
- Revoke: filters by key ID, owner ID, and active status.
- Rotate: selects the old key by key ID, owner ID, and active status; creates a replacement and revokes the old key with owner/status conditions.
- Secret handling: stores a SHA-256 hash; plaintext is returned only on creation/rotation and is not listed later.

This is the appropriate boundary for the current design. Keep service-role credentials server-side and continue deriving ownership from verified authentication.

## 3. Production deployment drift

The GitHub `main` source and client integration include configuration for:

- `allowedOrigins`
- `rateLimitPerMinute`
- `dailyRequestLimit`
- `monthlyRequestLimit`

Production Active version 3 does not implement these newer settings end-to-end:

- Create uses a fixed `rate_limit_per_minute = 60` and does not persist allowed origins or daily/monthly limits from the request.
- List does not return those newer fields.
- Rotate copies name, rate limit, and expiry, but not origins or daily/monthly quotas.
- The client `apps/client/src/apiKeys.ts` already sends these configuration values.

Consequently, the current UI may allow a user to enter settings that the deployed function silently ignores. The newer GitHub source must be reviewed and tested before any deployment. Do not deploy automatically as part of this audit.

## 4. Production data snapshot

At audit time:

- 4 API-key rows exist.
- All 4 have a non-null `user_id`.
- All 4 belong to one distinct owner.
- 2 are active and 2 are revoked.
- All are customer-mode keys; none are system-mode keys.

These are aggregate counts only; no key hashes or plaintext secrets are included in this report.

## 5. Follow-up decisions and work

1. Preserve the Edge Function + service-role CRUD boundary. Do not grant direct table privileges to `anon` or `authenticated` as a convenience.
2. Keep applied migration history immutable. Document the difference between recorded SQL, source file, and live schema; do not replay historical migrations on Production.
3. Review whether the checked-in migration source should carry an explicit reconciliation note or whether a new forward-only migration is justified. Do not recreate the three policies without a demonstrated requirement.
4. Prepare a separate, reviewed Edge Function deployment change so the deployed behavior matches the intended frontend settings.
5. Add tests for JWT validation, owner isolation, list/usage/create/revoke/rotate, settings persistence and copy-on-rotation, origin enforcement, rate limits, daily/monthly quotas, and cross-user denial.
6. Before deployment, verify behavior in a non-production environment and obtain explicit approval for Production deployment.

## Evidence files inspected

- `supabase/migrations/20261005020000_create_public_api_keys.sql`
- `supabase/migrations/20261005120000_link_api_keys_to_developer_users.sql`
- `supabase/functions/developer-api-keys/index.ts`
- `apps/client/src/apiKeys.ts`
- `docs/developer-dashboard/api-key-management-implementation.md`
- `docs/developer-dashboard/api-keys.md`
- Production schema grants, `pg_policies`, migration history, API-key aggregate counts, and deployed Edge Function version/source.

## Safety boundary

This report records observations and recommended work only. No Production DDL/DML, policy/grant changes, API-key rotation, Edge Function deployment, or customer-data changes were performed.
