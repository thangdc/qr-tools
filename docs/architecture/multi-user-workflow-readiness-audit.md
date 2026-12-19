# Multi-user workflow and billing readiness audit

**Original audit date:** 2026-12-02  
**Repository and Render follow-up:** 2026-12-19 (see section 5; no new Production database inspection)  
**Environment:** QR Tools Supabase Production, GitHub `main`, deployed Edge Functions  
**Mode:** Read-only audit; no schema, data, secrets, function, or deployment changes

## Executive conclusion

At the 2026-12-02 audit, the platform had **per-user workflow ownership**, but it does not yet support multiple members sharing one Organization workspace. The existing tenant authorization from PR #210 is a useful foundation, not an Organization tenancy implementation. All database counts, grants, function versions and billing observations in sections 1–4 are historical as of 2026-12-02 and were not independently re-queried on 2026-12-19.

The 2026-12-02 Production snapshot also does not demonstrate real API usage or credit billing activity: there are no workflow records, API request logs, credit wallets, or credit purchases. Production contains two workflow definitions owned by two distinct users; all four API keys belong to one of those owners. The other workflow owner has no API keys.

Do not start WS-01 backfill or assign billing records to workspaces until ownership mapping and the migration plan are reviewed. No customer or payment record should be assigned based only on email.

## 1. Workflow ownership and API-key inventory

Read-only Production queries on 2026-12-02 confirmed:

| Check | Result |
| --- | --- |
| Workflow definitions | 2 |
| Definitions with `owner_user_id` | 2 |
| Distinct workflow owners | 2 |
| Workflow records | 0 |
| API keys | 4 |
| Active / revoked keys | 2 / 2 |
| Distinct API-key owners | 1 |
| Keys with null `user_id` | 0 |
| Customer / system access modes | 4 / 0 |
| API request logs | 0 |

Ownership relationship:

- `equipment-maintenance` is owned by the user who owns all four API keys (two active, two revoked).
- `tenant-isolation-test-b` is owned by a different user and has no API keys.
- No workflow records exist for either definition.

The owner IDs were not copied into this report. No key hashes, tokens, customer emails, or payment references were retrieved for reporting.

### Interpretation

- The existing `owner_user_id` check from PR #210 is present in the current API code and the Production workflow definitions have owners.
- The data does not demonstrate two members collaborating on one shared workflow. The current model compares one API key's `user_id` to one workflow's `owner_user_id`; it has no workspace-membership lookup.
- Zero records and zero API request logs mean there is no Production evidence of workflow/API usage at audit time. This is consistent with the previously stated test-only usage, but it is not a substitute for an explicit customer inventory.

## 2. Workspace and tenant model

The inspected Production schema contains no tables or columns for:

- `workspaces`
- `workspace_members`
- Organization invitations or membership roles
- `workspace_id` on API keys, workflow definitions/records, usage, wallets, purchases, orders, payments, or invoices

Current resource ownership is user-scoped where present:

| Resource | Current ownership field |
| --- | --- |
| `api_keys` | `user_id` |
| `workflow_definitions` | `owner_user_id` |
| `workflow_records` | No owner column; access inherits from its workflow definition |
| `api_request_logs` | `api_key_id`; owner is derivable through `api_keys` |
| `api_credit_wallets` | `user_id` |
| `api_credit_purchases` | `user_id` |
| `orders` | No `user_id` or `workspace_id`; customer email and metadata are present |
| `payment_transactions` | No `user_id` or `workspace_id`; linked by `order_code` |
| `invoices` | No `user_id` or `workspace_id`; customer email is present |

**Conclusion:** Organization sharing is not implemented. WS-01 must introduce workspace ownership additively and preserve `user_id` / `owner_user_id` for creator attribution and compatibility.

## 3. API authorization and quota enforcement

### Verified code and database behavior

- PR #210 added explicit `api_keys.access_mode` (`customer` by default; `system` only when explicitly classified) and `workflow_definitions.owner_user_id`.
- FastAPI checks that a customer API key's `user_id` matches the workflow definition's `owner_user_id`; missing owners and mismatches fail closed. Both scan and action execution use the shared resolver.
- Production currently has four customer-mode keys and zero system-mode keys.
- Production `consume_api_request_quota(uuid)` locks the API-key row with `FOR UPDATE`, enforces minute/day/month limits, and atomically debits one prepaid credit from a user-owned wallet when the free daily/monthly quota is exhausted.
- The function is `SECURITY DEFINER`, uses an empty search path, and is executable by `service_role`, not `anon` or `authenticated`.
- API-key request logs are linked by `api_key_id`; current count is zero.

### Verification gaps

- Current automated FastAPI tests use a fake asyncpg pool. They do not exercise the live quota RPC, live database locks, or concurrent credit consumption.
- There are no live API request logs to establish that the public API has completed a customer workflow.
- The Production `developer-api-keys` Edge Function is Active version 3 and remains behind GitHub `main` for origin and daily/monthly quota settings. This is tracked separately in Issue #233; no deployment has been performed.

## 4. Billing, credits, and SePay

### Production snapshot

| Table / resource | Rows |
| --- | ---: |
| `orders` | 3 |
| `invoices` | 1 |
| `payment_transactions` | 1 |
| `api_credit_wallets` | 0 |
| `api_credit_purchases` | 0 |
| `api_request_logs` | 0 |

All three current orders are for `vietsoft-qr`: one paid and two pending. There are no API-credit orders or credit purchases in the current snapshot. The single payment transaction has a provider transaction ID.

### Idempotency and atomicity controls observed

- `orders.order_code` is unique.
- `payment_transactions(provider, provider_transaction_id)` is unique.
- `api_credit_purchases.order_code` is unique.
- `complete_api_credit_order` locks the purchase and order rows with `FOR UPDATE`, checks order amount/status, updates order and purchase status, and credits the wallet in one database function. A retry after payment returns the existing result rather than crediting again.
- `complete_qr_tools_order` is restricted to trusted service execution.
- Production Edge Functions are Active: `sepay-webhook` v12, `sepay-ipn` v14, and `api-credit-orders` v3. The credit-order function verifies the authenticated user before reading or creating that user's purchase.

### Callback-path consistency gap

The two active SePay callback paths do not have identical transaction-recording behavior:

- `sepay-webhook` inserts a `payment_transactions` row with provider `sepay` before calling the completion RPC. For a standard QR order, `complete_qr_tools_order` also inserts a row with provider `sepay_gateway`. If this path is the configured callback, the same provider transaction ID can therefore be recorded under two provider labels; the unique constraint is scoped to the provider + transaction ID pair, so it does not prevent that cross-label duplicate.
- `sepay-ipn` calls the completion RPC directly. `complete_qr_tools_order` records a standard QR transaction as `sepay_gateway`, but `complete_api_credit_order` does not insert a `payment_transactions` row. An API-credit purchase completed only through this IPN path would therefore not have the same transaction audit row.

The currently inspected single payment row is labelled `sepay_gateway`. The actual SePay callback URL/configuration and whether both endpoints can receive the same event were not verified. Treat callback selection, duplicate delivery, and API-credit transaction recording as **NEEDS_VERIFICATION**; do not change SePay settings without approval.

### Accounting gap

There is no immutable API-credit ledger table in the inspected schema. The wallet stores only the current balance; quota consumption decrements it directly. API request logs can provide request telemetry but are not a credit accounting ledger.

Before WS-03, define a ledger for top-ups, consumption, refunds, and adjustments with stable idempotency/source references. Reconcile wallet balances to ledger entries before moving billing ownership from users to workspaces.

### Ownership and RLS notes

- Credit wallets and credit purchases have RLS enabled and no direct `anon`/`authenticated` table privileges; trusted backend operations use service-role access.
- Orders, invoices, and payment transactions have RLS enabled. The inspected catalog has no RLS policies for these tables, while `anon` and `authenticated` have SELECT table privileges. With RLS enabled and no policies, ordinary client-role row access is denied by default; nevertheless, review and document whether these unused direct SELECT grants should be revoked as a separate hardening decision. No grants were changed.
- Orders and invoices are not currently linked to Auth users or workspaces by a typed ownership column. Do not infer a workspace owner from email alone.

## 5. Production deployment and end-to-end verification

### Render service verification (2026-12-02, read-only)

Render access is now connected. The single available workspace was confirmed before inspecting services.

| Service | Type | Live deploy at the 2026-12-02 audit | Result |
| --- | --- | --- | --- |
| `qr-tools-api` | Web Service, health path `/health` | Commit `44c8a4000998121d3cef371bcd926d7816fa2370` (PR #239) | Deploy/build succeeded; no error-level logs returned for the last 7 days |
| `qr-tools` | Static Site, publish path `apps/client/dist` | Same commit `44c8a4000998121d3cef371bcd926d7816fa2370` (PR #239) | Deploy/build succeeded |

Additional observations:

- The API's application logs show repeated internal `GET /health` responses with HTTP 200 on 2026-12-02.
- Render's API request-log query returned no request records, and HTTP request-count/latency metrics were empty. This does not prove there was no traffic; it means Render did not return evidence of customer API calls in the inspected window.
- The API instance had recent CPU/memory samples; the latest memory sample was approximately 63 MiB. No capacity conclusion is drawn from the short sample.
- The API process emitted a normal shutdown sequence after health checks. No corresponding service-failure event appeared in the inspected recent event history.
- The static site had no metrics in the queried window, which is expected for this type of resource.
- No Render Postgres instances were found; the application database is the separately managed Supabase project.
- Both services had auto-deploy enabled from `main`; PR #239 was the live revision on 2026-12-02. See the follow-up below for the newer verified deploy.

This verifies Render's recorded deploy state and internal API health checks only. It does **not** verify the public custom domain `api.thangdc.com`, independent-origin CORS/preflight, authenticated `/v1/scan`, `/v1/actions/execute`, or widget behavior. The public service URLs could not be fetched through the available web reader in this run, and no test API key was used.

### Repository and Render follow-up (2026-12-19, read-only)

- PR #241 merged at `dc2455d19a676c2070e4f83daec447a603b7dceb`; PR #242 merged at `e61e38f4431472d158ebf2cf0bc008a1ff75bcf6`.
- The #242 regression suite passed 18/18 cases on disposable PostgreSQL 17. The [post-merge security CI](https://github.com/thangdc/qr-tools/actions/runs/50452560696) passed Python, Deno, and database contract checks including the new regression step. The [post-merge build and Pages deployment](https://github.com/thangdc/qr-tools/actions/runs/50452560705) succeeded. CI does not prove the live Supabase schema.

| Render service | Live commit | Deploy ID | Finished (UTC) |
| --- | --- | --- | --- |
| `qr-tools` | `e61e38f` | `dep-dcj1ud7lk1mc73b2goeg` | 2026-12-19 06:08:14 |
| `qr-tools-api` | `e61e38f` | `dep-dcj1ud7lk1mc73b2gobg` | 2026-12-19 06:08:27 |

Both Render deployments were recorded as `live` with trigger `new_commit`. In a read-only query, 15 returned internal API health log entries between 06:12:52 and 06:13:52 UTC all reported HTTP 200. The error-level log query since 06:08:27 UTC returned no entries. This is a sampled internal health check, not a guarantee of uptime, public-domain availability, or customer API traffic.

Issue #233 remains open; Production Edge Function settings, database grants/counts, and SePay behavior were not re-queried during this follow-up. No deployment was triggered, and no Render or Supabase settings were changed during the follow-up.

### Remaining end-to-end gaps

- Public API health and live `/v1/scan` / `/v1/actions/execute` behavior from an independent customer origin.
- A real two-member shared-workflow test (there is no Organization membership model).
- Live CORS/preflight, expiry/revocation, quota boundary, and concurrent quota/credit tests against a controlled database target.
- Duplicate and out-of-order SePay delivery behavior under actual provider retries.
- A complete customer onboarding and billing journey.

No staging database is available. A paid Supabase Development Branch was previously declined. The existing CI uses isolated fakes and a disposable PostgreSQL fixture; it is not a substitute for live Supabase integration.

## 6. Recommended sequence

1. DONE (2026-12-19): repo-only API-key test and RLS/grants reconciliation PRs #241/#242 merged, with post-merge CI passing. Keep the Production Edge Function deployment in #233 blocked pending explicit approval. Review #243, WS-01 inventory #244 and read-only public smoke CI #245 separately.
2. Complete the remaining Phase 0 API/widget production verification when a safe test key and target are available.
3. WS-01: inventory every resource and owner, design additive workspace tables/nullable ownership columns, produce a dry-run backfill and reconciliation report, and define rollback. Do not apply it to Production yet.
4. WS-02: define membership/invitation/RBAC and cross-workspace authorization; reuse PR #210 only where the user-owner check remains appropriate.
5. WS-03: add an immutable workspace-scoped credit ledger and idempotent accounting before migrating wallet/order/payment ownership.
6. WS-04: build UI only after stable workspace and billing APIs exist.

## Safety boundary

This report is a read-only audit. No Production rows, schemas, grants, policies, RPCs, Edge Functions, secrets, SePay settings, Render settings, or deployments were changed. Any migration, data backfill, grant/policy adjustment, key rotation, or deployment requires a separate explicit approval.
