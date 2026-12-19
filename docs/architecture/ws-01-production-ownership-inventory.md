# WS-01 Production ownership inventory and dry-run backfill plan

**Inventory snapshot:** 2026-12-02  
**Design revision:** 2026-12-19  
**Scope:** Read-only inventory and proposed backfill rules for Personal Workspace provisioning  
**Environment:** QR Tools Supabase Production  
**Status:** Historical inventory verified on 2026-12-02; dry-run design only, not executed. No schema or data changes authorized/performed. Re-read the inventory before any approved execution.

## 1. Historical inventory (2026-12-02)

Read-only queries against Production confirmed the following on 2026-12-02. No database query or new snapshot was executed for the 2026-12-19 design revision; counts, references and schema must be re-verified before applying a plan.

| Resource | Historical count | Ownership evidence |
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

| Resource | Proposed Personal Workspace mapping | Expected preview from historical inventory (not executed) |
| --- | --- | --- |
| Every Auth user | Propose exactly one Personal Workspace keyed to that Auth user, with owner membership | 3 candidate workspaces and 3 candidate owner memberships |
| `api_keys` | Customer-mode keys only: valid `user_id` → that user's Personal Workspace; preserve key mode, status and expiry | 4 candidate rows map to 1 workspace |
| `workflow_definitions` | `owner_user_id` → that owner's Personal Workspace | 2 rows map to 2 workspaces |
| `workflow_records` | Inherit from parent `workflow_definitions` | 0 rows |
| `api_request_logs` | Resolve through the candidate API-key mapping only if historical attribution is unambiguous; preserve original key linkage | 0 rows |
| `api_credit_wallets` | Preview typed owner only; defer any assignment, balance or ledger move to WS-03 | 0 rows |
| `api_credit_purchases` | Preview typed owner only; defer assignment to WS-03 and verified payment reconciliation | 0 rows |
| `orders` | Requires verified owner mapping; do not infer from email | 3 unresolved |
| `payment_transactions` | Inherit only after parent order's workspace is verified | 1 unresolved through order |
| `invoices` | Inherit only after parent order's workspace is verified | 1 unresolved through order |

One Auth user in the historical snapshot has no API keys or workflow definitions. That user still requires a Personal Workspace if the accepted product rule is one Personal Workspace per Auth user.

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

## 4. Idempotent dry-run algorithm (design only; not executed)

### 4.1 Preview contract: strictly read-only

The preview and apply operations must be separate entry points with separate permissions. This PR supplies neither an executable script nor a migration. A future preview must use a verified read-only session against the intended database, with a consistent read snapshot (e.g. a read-only repeatable-read transaction), time/row limits and no side-effecting RPCs. It must not use DDL/DML, provision workspaces or memberships, mutate temporary or persistent tables, call signup/provisioning hooks, or execute a rollback-based write simulation against Production. A read-only role or transaction provides defense in depth; query review remains required. An optional exported report must be redacted and stored outside Production.

1. Record environment identity, schema revision, snapshot time, rule version, existing workspace/member counts and resource counts, null/invalid ownership counts, parent reference integrity, and any prior mappings. Stop if the required schema or privileges are unexpected.
2. Enumerate current Auth user IDs internally; avoid emails and unrelated profile data. The product rule is one Personal Workspace per eligible existing Auth user; validate account lifecycle eligibility with the owner before implementation, and never guess eligibility for missing/deleted users.
3. Resolve the proposed logical Personal Workspace key from the Auth user ID and workspace kind. Reuse an existing consistent Personal Workspace if exactly one exists. If none exists, emit a candidate creation action, not a physical workspace ID or insert. Multiple candidates, conflicting owners, or an inconsistent existing kind/membership are exceptions; never pick an arbitrary workspace. Organization workspaces must not satisfy the Personal Workspace rule.
4. Emit candidate owner-membership actions (or no-op for an already correct membership). Never create or change membership in the preview. A mismatched role, duplicate membership or ownership conflict must block the affected mapping rather than silently upgrade access.
5. Preview customer API-key and workflow-definition mapping only from the typed owner fields and the resolved Personal Workspace candidate. Classify system-mode keys separately: preserve their existing semantics, mark them excluded pending an explicit system-principal policy, and never infer customer ownership from a null owner, email or default workspace. Unknown modes and null/orphan customer owners are blocked. Keep revoked keys revoked.
6. Resolve workflow records via the authoritative parent definition and API request logs via the candidate API-key mapping; missing/ambiguous parents, ownership conflicts and unverifiable historical attribution are blocked. Preserve original linkage and do not rewrite historical attribution through a later key rotation or workspace transfer.
7. Preview user linkage for wallets and purchases only as informational and defer all billing ownership changes to WS-03. Leave orders, payments and invoices unresolved until reviewed authoritative typed ownership evidence and billing reconciliation exist. A child cannot be assigned while its parent order remains unresolved.
8. Produce a deterministic, sorted manifest: rule version, snapshot timestamp, source revision/environment, resource kind, opaque resource/owner reference, logical target key, action/status, reason code, current/proposed mapping and aggregate counts. Use `CANDIDATE_CREATE`, `CANDIDATE_MAP`, `NO_OP`, `BLOCKED`, `DEFERRED_WS03` and `EXCLUDED_SYSTEM` as mutually exclusive outcomes per in-scope resource. Use a protected, non-public manifest for row-level identifiers; public reports contain aggregate counts only, never keys, emails, payment references or raw customer data. Proposed targets are not real database rows. Distinguish actual before counts from projected counts. Every scoped input row must be counted exactly once, including zero-row tables.
9. For equal normalized input and rule version, the same logical mapping/actions and counts must result regardless of ordering or retry. A normalized manifest fingerprint excludes timestamps and run IDs but includes relevant ownership, source identity, mapping and rule version. A refreshed snapshot that differs must produce a new preview and require review.
10. Present the manifest and blockers for review. Before a separately approved apply, re-read and compare the environment, schema, permissions and relevant snapshot/fingerprint under appropriate locks or version checks. If any relevant ownership, membership or parent changed, stop and regenerate the preview. Missing or ambiguous important ownership blocks the affected row and any dependent row. No unresolved billing record or system key may be activated as customer-scoped access.

### 4.2 Safety invariants for a future approved implementation

- Preview is strictly read-only: before/after counts and contents remain unchanged; no workspace, membership, mapping, wallet or ledger entry is created, including when an error occurs.
- Enforce one Personal Workspace per eligible Auth user with a database uniqueness constraint on the canonical personal owner/kind (or equivalent partial uniqueness), and a unique `(workspace_id, user_id)` membership constraint. These are proposed requirements, not implemented schema. Existing conflicting rows require adjudication; no automatic merge or role escalation.
- Apply workspace creation and owner membership atomically using the enforced uniqueness contract; concurrent signup and backfill must resolve the same workspace and role, not duplicate them. Reuse consistent existing mappings, block a different existing mapping, and re-check typed source identity and parent references at write time.
- Preserve existing `user_id` and `owner_user_id` for attribution and compatibility. Existing API authorization and RLS remain effective through WS-01; a mapping is not authorization. Shared workspace access must wait for WS-02 membership/RBAC and cross-tenant verification.
- No guessed owners, cross-tenant grants, destructive changes, deletion, key rotation, status upgrades, payment-setting changes or silent overwrites. System credentials remain outside customer ownership.
- Every applied `workspace_id` must reference an actual workspace with verified source ownership, with child and parent mappings consistent. Orphans and conflicts stay blocked and reported; do not substitute a default.
- Repeating an approved apply produces no additional workspaces, owner memberships, mappings, wallet balances, credits, payment entitlements or other side effects. WS-01 must not modify balances or billing ownership; WS-03 owns the separate migration, including ledger and reconciliation.
- Reconcile proposed and actual counts for each resource, uniqueness, ownership consistency, and blocked/deferred/excluded exceptions. Abort the batch on unexpected write counts or mismatches; no shared access or new billing behavior is enabled by an incomplete batch.

## 5. Rollback and recovery (design only)

No rollback is necessary for this document or a genuinely read-only preview. For a later approved apply:

- Use additive nullable ownership columns and a reviewable migration. Record a durable batch ID, preview fingerprint, source revision, approval reference, execution timestamp and result. Record every intended and actual change using protected row references, original mapping, written mapping, original row version or equivalent concurrency token, and whether a workspace/membership was pre-existing or created by the batch. Keep accounting data out of this change log.
- Journal mutations atomically with their batch changes; commit only when integrity/count checks pass. A failure before commit rolls back the whole transaction. If batching is necessary, only acknowledged committed batches may be retried or compensated, with resumable idempotent journal entries. A failed or stale precondition blocks the affected batch.
- Before enabling workspace-owned writes, compensate only mappings actually written by the selected batch, restoring the captured prior value (including NULL) only when current values and row/version evidence still match the batch. Reuse existing rows, never remove unrelated or pre-existing mappings. Do not blindly clear every workspace ID.
- Leave batch-created workspace/member rows intact if referenced, used, or subsequently changed. Any cleanup of truly unused batch-created rows requires a separate reviewed dependency check and approval. Do not automatically drop new tables/columns, disable RLS, or delete records.
- If workspace-owned writes or membership changes have started, stop automated rollback, retain both ownership representations, reconcile intervening writes and dependencies, and use a reviewed compatibility/forward-fix plan. No compensation may revoke legitimate access or reassign a resource without evidence.
- Never reverse payment, order, invoice, credit, wallet balance, entitlement, or key state as part of a workspace ownership rollback. Record rollback results and unresolved conflicts in the batch journal; re-check legacy authorization, cross-tenant isolation and data counts before resuming rollout.

## 6. Blockers and decisions still needed

The inventory below is historical; verify the live schema and counts again before any approved apply. See the [multi-user readiness audit on main](https://github.com/thangdc/qr-tools/blob/main/docs/architecture/multi-user-workflow-readiness-audit.md) for the 2026-12-19 CI/Render checkpoint (not a fresh database snapshot). PRs #241 and #242 are merged; their API-key security regression CI passed. This does not validate WS-01.

- The 3 current orders have no typed owner mapping. One is paid and two are pending; their owner must be established before billing records are moved to a workspace.
- The current billing model is user-scoped and has no immutable credit ledger. WS-03 must define ledger accounting before wallet ownership is moved.
- Organization memberships and invitations do not exist. WS-02 must establish the authorization contract before shared workspace access is enabled.
- No disposable Supabase test target is available; no paid Development Branch was created.
- Confirm the Personal Workspace eligibility/lifecycle rule, system-principal handling and WS-02 authorization contract before implementation. No production migration is authorized.
- This is an inventory and dry-run plan only, not a migration specification ready to apply.

## 7. Acceptance test matrix (planned, not implemented or run)

Use synthetic fixtures in an isolated disposable PostgreSQL environment for future automated tests. No paid Supabase branch is required for the initial unit/contract tests. A real Supabase integration gate is separate and must be approved; mocked/fixture CI cannot prove production Auth/RLS semantics. All cases below remain NOT_RUN.

| ID | Scenario | Required outcome |
| --- | --- | --- |
| WS01-01 | Historical fixture: 3 users, 4 customer keys, 2 workflow definitions | 3 workspace and 3 owner-membership candidates; 4 keys map to 1 logical workspace, 2 definitions to 2; no writes |
| WS01-02 | Zero users/resources or zero rows in child tables | Zero relevant candidates; table totals still reported; no synthetic owners |
| WS01-03 | Identical input, reordered rows or repeated preview | Same normalized manifest fingerprint, actions and totals; no writes |
| WS01-04 | Existing correct Personal Workspace and owner membership | NO_OP; existing IDs preserved; no duplicate workspace/member |
| WS01-05 | Multiple Personal Workspaces, duplicate owner memberships, wrong role or conflicting owner | BLOCKED; no arbitrary choice or role escalation |
| WS01-06 | Existing Organization membership but no Personal Workspace | Propose Personal Workspace only; do not change Organization |
| WS01-07 | Valid active and revoked customer keys | Typed owner mapping only; access mode, status and expiry unchanged |
| WS01-08 | System key, null/orphan customer owner, unexpected access mode | System key excluded; invalid customer/mode blocked; no inferred customer workspace |
| WS01-09 | Null/orphan workflow owner | BLOCKED; dependent records blocked; no default owner |
| WS01-10 | Missing or ambiguous parent workflow/API key, conflicting child mapping or unverifiable historical attribution | BLOCKED; original links retained; no ownership rewrite |
| WS01-11 | Matching email on an order, no verified typed owner | Order/payment/invoice unresolved; zero billing ownership writes |
| WS01-12 | Existing wallets/purchases, including non-zero balances | Informational owner preview only; DEFERRED_WS03; balances/ledger unchanged |
| WS01-13 | Preview attempts a mutation, failure or side-effecting RPC | Read-only execution rejects mutation; all data/schema counts and contents unchanged |
| WS01-14 | Two concurrent approved provisioning/apply attempts for one user (fixture only) | Exactly one Personal Workspace and one owner membership; same verified logical target |
| WS01-15 | Approved apply retried after successful commit (fixture only) | No additional rows, memberships, role changes or financial effects |
| WS01-16 | Stale preview, owner/membership/version changed between preview and apply | Reject stale batch; require refreshed reviewed preview |
| WS01-17 | Customer cross-tenant read/scan/action attempts; revoked keys; excluded system keys | Unauthorized customer attempts and revoked keys fail closed. System keys gain no customer scope; explicitly authorized legacy system semantics remain unchanged. No sharing enabled |
| WS01-18 | Failure mid-transaction or count/integrity mismatch (fixture only) | Transaction rolls back; journal and domain mutations consistent |
| WS01-19 | Rollback committed batch with pre-existing mappings or later edits | Restore only exact batch-owned changes with matching versions; preserve unrelated/pre-existing/later data; flag conflict |
| WS01-20 | Rollback after workspace-owned writes or dependent records exist | Stop automated compensation; require reconciliation/forward-fix; no data or entitlement loss |
| WS01-21 | Missing, extra, misclassified or duplicated input rows in the manifest | Reconciliation fails; no apply approval until all scoped rows accounted for |
| WS01-22 | Exported preview and errors contain emails, raw keys, customer/payment identifiers | Redaction/secret checks fail; no public report or artifact exposing sensitive data |

**Release gate:** all applicable fixture tests pass, separately approved Supabase integration evidence covers real Auth/RLS, source and target ownership counts reconcile, unresolved rows remain blocked/deferred, and an owner reviews the current preview, rollout and rollback. This document's CI only validates the repository build; it does not execute the matrix or prove backfill safety.

## Safety boundary

The original inventory was produced from read-only Production queries on 2026-12-02. The 2026-12-19 revision changes design documentation only; no new database queries or executable dry-run/apply/rollback were performed. It does not create workspaces, memberships, columns, policies, grants, migrations, or backfill rows. No Production data, secrets, payment settings, or deployments were changed. Any implementation or execution requires separate explicit approval.
