# WS-01 Migration Design v1 — Workspace Foundation

> **Status:** Design only — not approved for execution  
> **Related:** ADR-0001, Epic #220, WS-01 #221  
> **Audit basis:** Read-only production inventory on 2026-11-30  
> **Safety boundary:** Proposed schema and migration logic only. Not executed against Supabase. No production data, schema, secrets, configuration, or deployment changed.

## 1. Goals and non-goals

### Goals
- Introduce the ADR-0001 ownership boundary: one Personal Workspace per user, with Organizations using the same workspace model.
- Preserve existing user_id / owner_user_id fields as creator, actor, compatibility, and audit references during migration.
- Backfill only resources whose ownership is represented by a verified user FK.
- Make provisioning and backfill idempotent and safe to retry.
- Preserve existing QR, workflow, API-key, and payment behavior during transition.
- Require reconciliation before enforcement or cutover.

### Non-goals for WS-01
- No Organization UI, invitation flow, or complete RBAC enforcement (WS-02).
- No wallet conversion, credit-ledger redesign, or billing cutover (WS-03).
- No destructive removal/renaming of legacy owner columns.
- No automatic assignment of historical QR subscription orders based on email.
- No API behavior, Edge Function, Render deployment, SePay setting, or production-data changes in this design task.

## 2. Verified production baseline

Project: QR Code, region ap-southeast-1, PostgreSQL 17.6.1.

| Object | Current observed state |
|---|---:|
| auth.users | 3 |
| public application tables | 14 |
| qr_items | 0 |
| api_keys | 4 (2 active, 2 revoked) |
| workflow_definitions | 2 |
| workflow_records | 0 |
| api_request_logs | 0 |
| api_credit_wallets | 0 |
| api_credit_purchases | 0 |
| orders | 3 (1 paid, 2 pending) |
| payment_transactions | 1 |
| invoices | 1 |
| Applied application migrations | 17 |

Observed ownership:
- One Auth user owns one workflow definition and no API keys.
- A second Auth user owns one workflow definition and all four API keys.
- A third Auth user has none of the counted QR/workflow/API-credit resources.
- All four API keys are customer mode with non-null user_id; none is system mode.
- Both workflow definitions have non-null owner_user_id.
- All three legacy orders are vietsoft-qr; none has metadata.userId, and none of their emails matches a current Auth user's email.
- Credit wallet and API credit purchase tables are empty at audit time.

Exact owner identities were intentionally not copied into this document. Confirm owner mappings in an authorized operational review before migration.

## 3. Proposed logical model

### 3.1 workspaces

| Column | Type | Notes |
|---|---|---|
| id | uuid | PK, generated UUID |
| name | text | Required display name |
| slug | text | Optional; unique if populated |
| workspace_type | text | personal or organization |
| owner_user_id | uuid | FK to auth.users; creator/owner attribution |
| created_at, updated_at | timestamptz | UTC timestamps |

Constraints:
- workspace_type CHECK in (personal, organization).
- Unique partial index on owner_user_id where workspace_type = personal and owner is not null. This enforces at most one Personal Workspace per user.
- owner_user_id is required for Personal Workspace.
- Organization ownership/administration is governed by memberships in WS-02; do not rely on owner_user_id alone for authorization.
- Do not cascade-delete financial or audit records if a user is deleted.

### 3.2 workspace_members

| Column | Type | Notes |
|---|---|---|
| workspace_id | uuid | FK to workspaces |
| user_id | uuid | FK to auth.users |
| role | text | owner, admin, member, billing |
| status | text | active, invited, suspended |
| joined_at | timestamptz | Nullable until accepted |
| created_at, updated_at | timestamptz | UTC timestamps |

Constraints:
- Composite PK (workspace_id, user_id).
- CHECK constraints for role and status.
- Index (user_id, status) for workspace selection and membership lookup.
- Personal Workspace provisioning inserts an active owner membership.
- Invitations and role transitions are implemented in WS-02, not this phase.

### 3.3 Workspace ownership on resources

Add nullable workspace_id uuid initially, with FK and index, to:

| Resource | Existing owner source | Backfill rule |
|---|---|---|
| qr_items | user_id | Join the user's Personal Workspace |
| api_keys | user_id | Join the user's Personal Workspace; preserve access_mode |
| workflow_definitions | owner_user_id | Join the owner's Personal Workspace |
| workflow_records | Definition relationship | Resolve through workflow_definitions; avoid duplicate ownership source |
| api_credit_wallets | user_id | Join user's Personal Workspace; table currently empty |
| api_credit_purchases | user_id | Join user's Personal Workspace; table currently empty |

Keep existing user columns unchanged. user_id and owner_user_id remain useful as creator/actor/audit information, but must not remain the long-term authorization boundary after approved cutover.

For workflow_records, preferred design is to derive workspace through the referenced workflow definition. Add a direct workspace_id only if query isolation/performance requirements prove it necessary; if added, enforce consistency with the definition (for example, a composite FK or trigger) so a record cannot claim a different workspace.

### 3.4 Financial and historical tables

Do not automatically backfill orders, payment_transactions, or invoices in WS-01.

Reason:
- The three current orders are historical vietsoft-qr subscription purchases, not API credit purchases.
- They have no explicit user ID and no metadata user ID.
- Their email values do not match current Auth users.
- Payment transactions and invoices are linked to orders, not directly to Auth users.

Preserve these rows and legal/payment history unchanged. A later, separately approved policy may associate a financial record with a workspace only where a verified identity/order relationship exists. Email equality by itself is not sufficient authorization evidence.

## 4. Proposed DDL shape (illustrative, not executable)

The following is a design sketch, not a migration script. Names/types/defaults must be checked against current naming conventions and existing migrations before implementation.

~~~sql
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text,
  workspace_type text not null
    check (workspace_type in ('personal', 'organization')),
  owner_user_id uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint personal_workspace_requires_owner
    check (workspace_type <> 'personal' or owner_user_id is not null)
);

create unique index workspaces_one_personal_per_owner
  on public.workspaces(owner_user_id)
  where workspace_type = 'personal';

create unique index workspaces_slug_unique
  on public.workspaces(slug)
  where slug is not null;

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  role text not null check (role in ('owner', 'admin', 'member', 'billing')),
  status text not null default 'active'
    check (status in ('active', 'invited', 'suspended')),
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index workspace_members_user_status_idx
  on public.workspace_members(user_id, status);

-- Add nullable workspace_id + FK + index to each approved resource table.
-- Do not set NOT NULL or remove legacy owner columns in WS-01.
~~~

Implementation notes:
- Use the project's established UUID extension/function and timestamp conventions.
- Decide whether slug is required for organizations or generated later; it is not an authorization key.
- A Personal Workspace's owner membership must be created in the same transaction as workspace provisioning.
- Prefer a database function/trigger for signup provisioning only after checking the existing Auth trigger chain. It must be idempotent and must not break current signup.
- A unique partial index is the final concurrency guard; do not rely on application-side check-then-insert alone.

## 5. Provisioning and backfill algorithm

### 5.1 Personal Workspace provisioning

For each Auth user:
1. Attempt to insert a Personal Workspace for that user.
2. Use conflict-safe semantics against the unique partial index to handle retries/concurrent signup.
3. Resolve the canonical Personal Workspace ID for that user.
4. Insert an active owner membership with conflict-safe semantics.
5. Verify exactly one Personal Workspace and one active owner membership exist.

Signup hook/trigger design must first inspect existing triggers and functions. Do not add a second competing signup hook without understanding the current chain.

### 5.2 Existing user-owned resources

For each resource table in §3.3:
1. Join its legacy owner FK to workspaces.owner_user_id where workspace_type = personal.
2. Update only rows where workspace_id IS NULL.
3. Never overwrite a non-null workspace assignment automatically.
4. Record unresolved/orphan rows and stop before enforcement if any exist.
5. Re-run safely; a second run should make zero additional changes.

Do not infer ownership from QR payload fields, API key prefixes, email, IP address, or user metadata.

### 5.3 API key compatibility

- Preserve access_mode exactly.
- Do not convert any key to system mode based on null ownership, key prefix, or operational assumptions.
- Existing four customer keys have user_id; map each through that exact user's Personal Workspace.
- API authorization cutover must be coordinated with WS-02 and existing tenant authorization behavior from PR #210. Do not change the API resolver as part of this design-only phase.

### 5.4 Billing compatibility

- Do not alter api_credit_wallets or api_credit_purchases in WS-01 beyond additive nullable workspace ownership when implementation is approved.
- WS-03 must migrate wallet uniqueness/locking boundary from user to workspace and preserve atomic quota consumption.
- Preserve immutable purchase/payment history and SePay provider transaction idempotency.
- Do not change complete_api_credit_order, consume_api_request_quota, or webhook behavior in WS-01.

## 6. RLS and authorization design constraints

RLS must be designed and tested before any workspace-scoped client access is enabled.

- A user's access to a workspace must be based on an active workspace_members row, not client-provided workspace_id, user_metadata, or a locally stored selected workspace.
- The active workspace selected in the UI is context only; every query and API request must independently authorize membership.
- Organization members must not gain access to another workspace by changing a UUID in a request.
- Do not make workspace_id writable by arbitrary clients without a membership check.
- Avoid recursive RLS policy designs that query workspace_members under policies that recursively depend on themselves; use a carefully reviewed helper function with a fixed search_path and least-privilege grants if needed.
- Keep service-role-only financial RPCs server-side. Never expose service-role credentials to browser/SDK clients.
- API keys must be scoped to a workspace after WS-02; a valid API key is not by itself proof of membership for a human user.
- Add cross-tenant negative tests for every resource class before enabling organization sharing.

WS-01 may add tables and nullable columns, but must not broaden RLS or grant new client access without an approved WS-02 security design.

## 7. Migration rollout plan

| Stage | Work | Gate |
|---|---|---|
| 0 | Confirm owner mapping for both workflows and four API keys; inspect Auth triggers, grants, indexes, FKs, all schemas | Written mapping approval |
| 1 | Add workspace tables, constraints, indexes; add nullable resource workspace_id columns | Migration review + rollback review |
| 2 | Provision Personal Workspaces and owner memberships for existing users | Count and uniqueness reconciliation |
| 3 | Backfill approved user-owned resources in bounded, repeatable batches | Zero unresolved ownership rows |
| 4 | Run read-only before/after reconciliation and application compatibility tests | All acceptance criteria pass |
| 5 | Keep legacy columns and dual-read/compatibility behavior while monitoring | Separate approval required |
| 6 | Enforce non-null/FK/RLS cutover only in later approved work | WS-02 security review and explicit release approval |

No stage should automatically run from CI or a deployment hook without an explicit production release decision.

## 8. Reconciliation queries and expected invariants

Illustrative checks to implement and review before execution:

~~~sql
-- Exactly one Personal Workspace per Auth user after provisioning.
select u.id
from auth.users u
left join public.workspaces w
  on w.owner_user_id = u.id
 and w.workspace_type = 'personal'
group by u.id
having count(w.id) <> 1;

-- Every active Personal Workspace owner has an active owner membership.
select w.id, w.owner_user_id
from public.workspaces w
left join public.workspace_members m
  on m.workspace_id = w.id
 and m.user_id = w.owner_user_id
 and m.role = 'owner'
 and m.status = 'active'
where w.workspace_type = 'personal'
  and m.user_id is null;

-- No approved user-owned resource remains unmapped after backfill.
select count(*) from public.api_keys
where user_id is not null and workspace_id is null;

select count(*) from public.workflow_definitions
where owner_user_id is not null and workspace_id is null;

-- No cross-owner mapping.
select count(*)
from public.api_keys k
join public.workspaces w on w.id = k.workspace_id
where w.workspace_type = 'personal'
  and w.owner_user_id is distinct from k.user_id;
~~~

Equivalent checks are required for qr_items, wallets, and credit purchases. Workflow records must be checked through their definition relationship. Reconciliation should report counts by table, owner fingerprint, and exception category without exporting secrets or personal identifiers into issue comments.

## 9. Rollback and recovery

Before implementation:
- Capture migration version, schema snapshot, row counts, index/constraint definitions, RLS policies, grants, and Auth trigger/function definitions.
- Ensure a tested database backup/PITR recovery point and confirm restore procedure.
- Run migration first in a non-production environment with representative data.

If a migration fails before backfill:
- Roll back the additive DDL transaction where possible.

If backfill partially completes:
- Stop application cutover.
- Keep legacy owner columns authoritative.
- Re-run only idempotent workspace_id IS NULL updates after fixing the mapping issue, or clear only specifically identified incorrect new workspace assignments under an approved recovery plan.
- Do not drop workspace tables/columns blindly if any application process has started writing them.

After any production rollout, rollback must preserve both old and new ownership references. Do not remove new columns until a separately reviewed recovery decision confirms they are unused and no data would be lost.

## 10. Acceptance criteria

- [ ] One and only one Personal Workspace exists for every Auth user.
- [ ] Each Personal Workspace owner has exactly one active owner membership.
- [ ] Provisioning is safe under retry and concurrent signup.
- [ ] All approved existing qr_items, API keys, and workflow definitions map to the correct Personal Workspace.
- [ ] No API key changes access_mode as a side effect.
- [ ] Workflow records resolve to the same workspace as their definition.
- [ ] No historical order, payment transaction, or invoice is assigned without verified ownership evidence.
- [ ] No resource is silently orphaned or assigned to a different user's workspace.
- [ ] Existing API, widget, QR, payment, and login flows remain compatible.
- [ ] RLS and cross-tenant tests demonstrate no cross-workspace reads/writes.
- [ ] Migration is idempotent and reconciliation results are reproducible.
- [ ] Rollback/recovery has been tested outside production.
- [ ] Production execution is separately approved by the user.

## 11. Decisions still required

1. **Owner mapping confirmation:** Are the currently stored owners of the two workflow definitions and four customer API keys the intended owners? The audit found two distinct users in these ownership groups; confirm against actual customer records before migration.
2. **Legacy order policy:** Keep the three historical QR subscription orders, payments, and invoices independent of workspace unless an authoritative customer identity link is later found. This is the safe default recommendation.
3. **Signup provisioning mechanism:** Confirm the existing Auth trigger/function chain and choose one idempotent provisioning path after inspecting it.
4. **Scope of future Organization resources:** Confirm which current resource classes should be shareable with Organization members; default proposal is QR items, workflows/records, API keys, and workspace billing, with financial audit records visible only under explicit role/policy rules.

---

**Execution status: NOT RUN.** This is a design artifact only. No SQL in this document has been applied to Supabase.
