# WS-01 Implementation Plan v1 — Workspace Foundation

> **Status:** Planning only — not approved for implementation or production execution  
> **Related:** [ADR-0001](../adr/0001-workspace-tenancy.md), [Migration Design v1](./ws-01-migration-design-v1.md), Epic #220, WS-01 #221  
> **Baseline:** Read-only production audit on 2026-11-30  
> **Safety boundary:** This plan creates no migration SQL and authorizes no database, application, configuration, or production changes.

## 1. Executive decision

Implement WS-01 as an additive, backward-compatible foundation in small, independently reviewable steps. Keep legacy user ownership authoritative until mapping, compatibility, and reconciliation gates pass. Do not switch API authorization, billing, RLS access, or frontend workspace selection in WS-01.

The implementation is split into:
1. **Preflight evidence and mapping approval** — no writes.
2. **Schema foundation** — additive tables and nullable ownership columns, first tested locally/staging.
3. **Idempotent Personal Workspace provisioning** — one per Auth user, with owner membership.
4. **Controlled backfill** — only explicitly approved user-owned resources.
5. **Reconciliation and compatibility verification** — no cutover.
6. **Separate WS-02 / WS-03 work** — membership authorization and billing semantics.

## 2. Verified facts and unresolved gates

### Verified at audit time
- Production project: QR Code, PostgreSQL 17.6.1, region `ap-southeast-1`.
- 3 Auth users; 2 workflow definitions; 4 customer-mode API keys (2 active, 2 revoked).
- Both workflow definitions have `owner_user_id`; all four API keys have non-null `user_id`.
- `qr_items`, `workflow_records`, `api_request_logs`, `api_credit_wallets`, and `api_credit_purchases` were empty.
- 3 historical `vietsoft-qr` orders, 1 payment transaction, and 1 invoice exist. The orders do not have a verified Auth-user relationship; they are excluded from automatic workspace mapping.
- The read-only production inventory reported 17 applied application migrations. The `main` branch's visible `supabase/migrations` directory contains 15 SQL files, ending with `20261010180000_add_workflow_tenant_ownership.sql`. Reconcile this discrepancy (including migration history/table conventions) before implementation.
- The existing API-key/workflow ownership behavior from PR #210 must be preserved and reused, not reimplemented.
- A read-only catalog query on 2026-11-30 found no user-defined trigger attached to `auth.users` (query result: zero rows). This does **not** establish that application signup code or Auth hooks do not perform provisioning elsewhere.

### Must be resolved before any production backfill
- The operator must confirm that the currently stored owners of both workflows and all four API keys match the intended customer accounts. Confirmation must be recorded without posting user IDs, emails, or API key material in GitHub.
- Inspect the complete current signup flow (frontend, backend, Auth hooks, Edge Functions, database functions) and decide the single provisioning entry point. Do not add a competing trigger.
- Confirm exact live schema, FK delete actions, indexes, grants, RLS policies, and migration history immediately before implementation; the inventory is a dated snapshot.
- Confirm whether QR items are expected to be workspace-owned in this release (the table was empty at audit time).
- Confirm which future organization-shared resource classes are in scope. Do not infer that usage logs or financial records need direct workspace ownership simply because they exist.

## 3. Scope matrix

| Resource | WS-01 action | Reason / boundary |
|---|---|---|
| `workspaces` | Create | Common Personal / Organization container |
| `workspace_members` | Create | Membership foundation; no invitation UI or full RBAC in WS-01 |
| `qr_items` | Add nullable `workspace_id`; backfill from verified `user_id` | Table currently empty; preserve `user_id` |
| `api_keys` | Add nullable `workspace_id`; backfill from exact `user_id` | Preserve `access_mode`, status, limits, origins and key hashes |
| `workflow_definitions` | Add nullable `workspace_id`; backfill from verified `owner_user_id` | Preserve `owner_user_id` and PR #210 authorization |
| `workflow_records` | No direct column initially; resolve through definition FK | Avoid two competing ownership sources |
| `api_credit_wallets` | Additive nullable `workspace_id` only if implementation review confirms compatibility; no balance or key changes | WS-03 owns wallet key/locking/billing cutover |
| `api_credit_purchases` | Add nullable `workspace_id` only if required and safe; currently empty | Preserve immutable purchase/payment history |
| `api_request_logs` | No direct column in WS-01; derive through API key if reporting needs it | No direct owner observed; avoid redundant scope |
| `orders`, `payment_transactions`, `invoices` | Exclude from automatic backfill | Historical rows have no verified user identity link |
| execution logs | Exclude unless an actual table and ownership requirement are verified | Do not design against hypothetical tables |

**Important scope correction:** Issue #221's original broad wording mentions usage logs and financial tables. This plan narrows automatic ownership mapping to the verified, user-owned resource paths above. Any expansion requires evidence and an explicit design update.

## 4. Implementation sequence

### Step 0 — preflight (read-only)
- Re-run schema/migration inventory against the target environment.
- Inspect signup code and every Auth trigger/hook path.
- Inspect current RLS, grants, FK constraints, indexes, and all functions called by API key quota/payment flows.
- Reconcile workflow owner and API-key owner mappings with the authorized customer/operator records.
- Record only aggregate counts and pass/fail evidence in GitHub.
- Verify the PR #210 migration is present in the target environment and the deployed API expects the same schema.

**Gate 0:** No migration file is authored for production use until owner mapping is confirmed and the signup path is understood.

### Step 1 — schema migration (additive only)
- Add `public.workspaces` and `public.workspace_members` with PK/FK/check constraints and indexes.
- Enforce at most one Personal Workspace per user with a unique partial index; require an owner for Personal Workspaces.
- Add nullable `workspace_id` plus FK/index to the approved resource tables only.
- Keep all existing owner columns, primary keys, wallet uniqueness, RPC signatures, grants and RLS policies unchanged.
- Do not create broad authenticated policies or grant browser access to the new tables in this step.
- Do not add a signup trigger until Step 0 selects and reviews the single provisioning mechanism.

**Gate 1:** Migration applies cleanly in local/staging against a production-like schema; schema diff, lock impact, rollback, grants and RLS reviewed.

### Step 2 — Personal Workspace provisioning
- Implement one canonical, idempotent provisioning operation.
- Guarantee one Personal Workspace per Auth user under concurrent signup/retry using the database uniqueness constraint, not application check-then-insert.
- Create the active `owner` membership in the same transaction as the workspace.
- Make the operation safe for existing users and new signups.
- Ensure failure does not leave a workspace without its owner membership.
- Do not create Organizations or invitations in WS-01.

**Gate 2:** Automated tests prove first signup, repeat invocation, concurrent invocation, transaction rollback, and existing-user provisioning.

### Step 3 — backfill
- Run only after mapping approval.
- Backfill in bounded transactions, updating rows only when `workspace_id IS NULL`.
- Map `qr_items.user_id` and `api_keys.user_id` to that user's Personal Workspace.
- Map `workflow_definitions.owner_user_id` to that user's Personal Workspace.
- Do not infer owner from email, QR payload, API key prefix/hash, IP, user metadata, or payment metadata.
- Keep `access_mode` exactly as stored; never convert customer/system mode as a side effect.
- For wallet/credit tables, only add ownership metadata if required by the approved design; do not change balance semantics or quota RPC behavior.
- Leave historical orders, payments and invoices unchanged and unassigned.

**Gate 3:** Zero unexplained orphan/ambiguous mappings; every update has before/after counts; a second run changes zero rows.

### Step 4 — verification (still no cutover)
- Reconcile exactly one Personal Workspace per Auth user.
- Reconcile exactly one active owner membership for each Personal Workspace.
- Verify each mapped resource belongs to the Personal Workspace of its unchanged legacy owner.
- Verify workflow records inherit workspace through their definition.
- Test existing login, QR, API scan, action execution, widget, payment and quota flows.
- Add negative tests ensuring a user cannot access another workspace by changing a workspace UUID.
- Confirm no new browser-facing access was granted by the schema migration.
- Verify rollback in a non-production environment.

**Gate 4:** All acceptance criteria pass and a separate release approval is obtained before any production execution.

## 5. Required test matrix

| Area | Positive tests | Negative / race tests |
|---|---|---|
| Provisioning | New and existing Auth user receives Personal Workspace + owner membership | Concurrent duplicate provisioning; retry; failure between inserts |
| Constraints | Personal Workspace requires owner; valid roles/statuses | Duplicate Personal Workspace for same user; invalid role/status |
| Backfill | Each approved resource maps to its legacy owner's Personal Workspace | Orphan owner, missing workspace, pre-existing conflicting workspace_id |
| API keys | Existing customer key still resolves only its owned workflow | Cross-owner key/workflow mismatch denied; access_mode unchanged |
| Workflow records | Access resolves through definition | Record cannot escape definition's workspace |
| Billing compatibility | Existing quota/payment RPC contracts unchanged | No cross-user wallet consumption; no duplicate payment crediting |
| RLS / grants | Existing client behavior unchanged | New tables/columns do not become unintentionally readable/writable |
| Idempotency | Re-running provisioning/backfill has no further effect | Partial failure and retry do not duplicate or reassign data |

## 6. Migration and recovery controls

- Use the repository's Supabase migration workflow and naming convention; create a migration with the installed Supabase CLI's `supabase migration new` command only when implementation is explicitly authorized.
- Do not use `apply_migration` on production as an exploratory iteration mechanism.
- Before a production change, capture schema, migration history, policies, grants, trigger/function definitions, aggregate row counts, and a verified backup/PITR recovery point.
- Test on local/staging first; run Supabase security advisors and review all function privileges/search paths.
- Keep legacy owner columns authoritative through WS-01.
- If backfill detects any mismatch, stop; do not auto-correct or overwrite a non-null `workspace_id`.
- Do not remove new columns/tables during rollback if any process has started writing them; follow a reviewed recovery procedure.

## 7. Explicitly out of scope

- Organization invitation, acceptance, role-management UI and complete RBAC (WS-02).
- Workspace-scoped wallet locking, credit ledger, quota consumption and SePay billing cutover (WS-03).
- Workspace selector, workspace management and organization UI (WS-04).
- Historical order/payment/invoice attribution.
- Direct workspace_id on workflow records or usage logs without a proven need.
- Non-null enforcement, legacy-column removal, API authorization cutover, new RLS access, production deployment or migration execution.

## 8. Exit criteria for WS-01

- [ ] Scope and owner mapping approved.
- [ ] Signup provisioning path selected after complete flow inspection.
- [ ] Additive migration reviewed and tested locally/staging.
- [ ] One Personal Workspace and active owner membership per Auth user.
- [ ] Approved resources mapped correctly; no guessed ownership.
- [ ] Existing API key `access_mode` and PR #210 authorization behavior preserved.
- [ ] Historical financial records unchanged.
- [ ] Idempotency, concurrency, rollback and cross-tenant tests pass.
- [ ] Before/after reconciliation report contains no unresolved exceptions.
- [ ] Production execution is separately approved by the user.

---

**Current execution status: NOT STARTED.** This plan is documentation only. No SQL was generated or applied, and no application or production state was changed.
