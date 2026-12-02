# WS-01 Production ownership inventory and dry-run backfill plan

**Date:** 2026-12-02  
**Scope:** Read-only inventory and proposed backfill rules for Personal Workspace provisioning  
**Environment:** QR Tools Supabase Production  
**Status:** Inventory verified; no schema or data changes authorized/performed

## 1. Current inventory

Read-only queries against Production confirmed:

| Resource | Current count | Ownership evidence |
| --- | ---: | --- |
| Auth users | 3 | Auth user IDs |
| Workflow definitions | 2 | Both have valid `owner_user_id`; 2 distinct owners |
| Workflow records | 0 | No rows to backfill |
| API keys | 4 | All 4 have valid `user_id`; 1 distinct owner |
| API request logs | 0 | No rows to backfill |
| API credit wallets | 0 | No rows to backfill |
| API credit purchases | 0 | No rows to backfill |
| Orders | 3 | Email only; no `user_id` or `workspace_id` |
| Payment transactions | 1 | Linked to an order by `order_code`; no owner column |
| Invoices | 1 | Linked to an order by `order_id`; no owner column |

Additional verified facts:

- The 4 API keys are all `customer` mode: 2 active, 2 revoked; no system-mode keys exist.
- All API-key and workflow owner references point to existing Auth users.
- The two workflows are `equipment-maintenance` and `tenant-isolation-test-b`. The first owner's account has all 4 API keys; the second owner has none.
- All three orders are `vietsoft-qr`: one paid and two pending.
- None of the orders has `userId` or `workspaceId` in its metadata; all have a customer email.
- There are no `workspaces`, `workspace_members`, or credit-ledger tables, and no `workspace_id` columns on the inspected resources.

No user IDs, emails, API key hashes, secrets, or payment references are copied into this document.

## 2. Proposed authoritative mapping

The following mapping is based on typed owner fields, not inferred email identity:

| Resource | Proposed Personal Workspace mapping | Current dry-run result |
| --- | --- | --- |
| Every Auth user | Create exactly one Personal Workspace keyed to that Auth user | 3 candidate workspaces |
| `api_keys` | `api_keys.user_id` → that user's Personal Workspace | 4 rows map to 1 workspace |
| `workflow_definitions` | `owner_user_id` → that owner's Personal Workspace | 2 rows map to 2 workspaces |
| `workflow_records` | Inherit from parent `workflow_definitions` | 0 rows |
| `api_request_logs` | Resolve through `api_key_id` → `api_keys.workspace_id` | 0 rows |
| `api_credit_wallets` | `user_id` → Personal Workspace | 0 rows |
| `api_credit_purchases` | `user_id` → Personal Workspace | 0 rows |
| `orders` | Requires verified owner mapping; do not infer from email | 3 unresolved |
| `payment_transactions` | Inherit only after parent order's workspace is verified | 1 unresolved through order |
| `invoices` | Inherit only after parent order's workspace is verified | 1 unresolved through order |

One Auth user currently has no API keys or workflow definitions. That user still requires a Personal Workspace if the accepted product rule is one Personal Workspace per Auth user.

## 3. Why orders, payments, and invoices remain unresolved

The current schema links:

- `payment_transactions.order_code` to `orders.order_code`.
- `invoices.order_id` to `orders.id`.

But `orders`, `payment_transactions`, and `invoices` have no typed Auth-user or workspace owner column. The orders have customer email fields, but email equality is not sufficient proof of ownership or workspace membership.

Therefore:

- Do not assign these records by matching email to `auth.users.email`.
- Do not derive ownership from a payment reference, product, plan, or current login.
- Keep the workspace mapping unresolved until a trusted order-to-user mapping is evidenced or the customer confirms it.
- Preserve the existing order/payment/invoice relationships and all payment references.

## 4. Idempotent dry-run algorithm (not executed)

1. Capture a before-snapshot: Auth user count, workspace count, owner counts, per-table row counts, null owner counts, and foreign-key integrity.
2. Enumerate Auth users without exporting email addresses or other profile data.
3. For each Auth user, resolve or propose one Personal Workspace using a deterministic unique key. Repeated runs must return the same workspace, not create duplicates.
4. Create the owner membership for each Personal Workspace using an idempotent unique constraint.
5. Produce a mapping preview for API keys and workflow definitions using only `user_id` and `owner_user_id`.
6. Resolve workflow records through their parent workflow and request logs through their API key; do not invent owner fields for child rows.
7. Leave orders, payment transactions, and invoices unmapped unless a trusted owner mapping is supplied.
8. Produce before/after counts and explicit exception rows for every unresolved, orphaned, or ambiguous resource.
9. Require a review of the preview and a separate approval before any migration or backfill is executed.

### Required safety invariants

- Exactly one Personal Workspace per Auth user, including under concurrent signup/retry.
- Existing `user_id` and `owner_user_id` remain intact for audit and compatibility.
- No resource is silently assigned to a guessed owner.
- No destructive changes, data cleanup, key rotation, or payment-setting changes.
- Every assigned `workspace_id` must reference an existing workspace and an authoritative owner mapping.
- Re-running the backfill must not duplicate workspaces, memberships, wallet balances, credits, or payment entitlements.

## 5. Rollback and recovery

Before production rollout, define a transaction-safe migration and record the exact before-snapshot. Since the proposed ownership columns are nullable/additive:

- Before any new workspace-owned writes are enabled, a failed backfill can be rolled back by removing only the workspace mappings written by that backfill while preserving all legacy owner fields.
- Do not drop new tables or columns automatically during rollback.
- After workspace-owned writes begin, rollback must preserve both workspace and legacy ownership data; use a reviewed compatibility window and reconcile all writes before any rollback.
- Never reverse payment, invoice, credit, or order state as part of a workspace ownership rollback.

## 6. Blockers and decisions still needed

- The 3 current orders have no typed owner mapping. One is paid and two are pending; their owner must be established before billing records are moved to a workspace.
- The current billing model is user-scoped and has no immutable credit ledger. WS-03 must define ledger accounting before wallet ownership is moved.
- Organization memberships and invitations do not exist. WS-02 must establish the authorization contract before shared workspace access is enabled.
- No disposable Supabase test target is available; no paid Development Branch was created.
- This is an inventory and dry-run plan only, not a migration specification ready to apply.

## Safety boundary

This document was produced from read-only Production queries. It does not create workspaces, memberships, columns, policies, grants, migrations, or backfill rows. No Production data, secrets, payment settings, or deployments were changed. Any implementation or execution requires separate explicit approval.
