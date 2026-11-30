# ADR-0001: Workspace tenancy — Personal Workspace + Organization

- **Status:** Accepted
- **Date:** 2026-11-30
- **Owners:** Product / Engineering
- **Scope:** QR Tools
- **Related:** GitHub issue #217 (multi-user readiness and metering audit), PR #210 (existing workflow tenant authorization)

## Context

QR Tools is evolving from an individual QR generator into a workflow platform used by both individuals and businesses. A business needs multiple members to share authorized workflows and records while keeping access, API keys, usage, and billing isolated from other customers.

The current product and database already contain user-owned resources and an existing tenant/workflow authorization implementation recorded in PR #210. Existing customer data, API keys, workflows, payment records, and public API/widget behavior must be preserved. The actual production migration state and ownership mapping remain evidence-gated; documentation or a merged PR is not proof of production readiness.

The platform must support individual customers without forcing them to understand organizations, while allowing a user to participate in multiple organizations.

## Decision

Adopt **Personal Workspace + Organization** as the resource ownership and tenant boundary.

1. Every authenticated user has exactly one Personal Workspace, provisioned idempotently.
2. A user may create or join multiple Organization Workspaces.
3. An Organization Workspace may contain multiple members with explicit roles and statuses.
4. Workflows, records, API keys, usage, credits, orders, payments, and related resources are owned by a workspace.
5. Keep existing `user_id` fields initially for creator/actor audit attribution and backward compatibility. Do not use `user_id` as the sole resource ownership boundary after migration.
6. Keep the existing Supabase/Postgres, FastAPI, Edge Functions, frontend, SDK/widget, and SePay stack. No platform rewrite or service split is authorized by this ADR.

## Domain model

### Workspace

Proposed `workspaces` fields:

- `id`
- `name`
- `slug`
- `type`: `personal` | `organization`
- `owner_user_id`
- `created_at`, `updated_at`

Invariants:

- One and only one Personal Workspace per user.
- Organization has an accountable owner.
- A user may belong to many organizations.
- Workspace identifiers are not proof of authorization.
- Owner transfer and last-owner protection must be explicit.

### Membership and invitations

Proposed `workspace_members` fields:

- `id`, `workspace_id`, `user_id`
- `role`: `owner` | `admin` | `member` | `billing`
- `status`: `active` | `invited` | `suspended`
- `joined_at`

Proposed `workspace_invitations` fields:

- `id`, `workspace_id`, `email`, `role`
- `token_hash`, `expires_at`, `invited_by`, `accepted_at`

Invitation tokens must be random, stored as hashes, time-limited, single-use, and bound to the intended workspace and invitee. Enforce uniqueness for active memberships/invitations as appropriate.

Optional supporting tables include `workspace_audit_logs` and `workspace_settings`; add them only with a concrete use case and retention policy.

## Authorization and security

- Supabase Auth identifies the user; API-key authentication identifies a service/client credential. These are separate authentication paths.
- Every protected operation resolves the workspace from a trusted authenticated membership or a validated workspace-bound API key.
- Never trust a client-supplied `workspace_id`, user-editable metadata, or a missing `user_id` as authorization.
- RLS policies must verify active workspace membership and the required role/action.
- FastAPI and Edge Functions must enforce the same tenant boundary; UI hiding is not authorization.
- API keys belong to one workspace and retain creator attribution, scopes, workflow/origin restrictions, expiry/revocation, and quotas.
- Use least privilege. A member must not gain billing or administration privileges by default.
- Add automated same-workspace allow and cross-workspace deny tests for reads and mutations.

### Initial role semantics

| Role | Intended capabilities |
|---|---|
| owner | Full workspace control, ownership transfer, members, resources, billing |
| admin | Manage members and operational resources; no ownership transfer |
| member | Use explicitly permitted workflows/resources |
| billing | View usage and billing records; top-up/payment actions only if explicitly granted |

The final permission matrix must be encoded and tested rather than inferred from UI behavior.

## Billing and usage

- One logical credit wallet per workspace.
- An immutable credit ledger records top-ups, consumption, refunds, and adjustments with references and actor attribution.
- Credit consumption must be atomic, concurrency-safe, and idempotent; balances must not become negative through races or retries.
- Orders, payments, entitlements, usage events, and reconciliation are workspace-scoped.
- Keep SePay. Webhook processing must be signature-verified where supported, idempotent, and safe against duplicate or out-of-order delivery.
- Never change live payment credentials, settlement settings, or production balances as part of documentation/backlog work.

## API and application implications

Introduce workspace-aware operations incrementally. Candidate API surface:

- `GET /v1/workspaces`
- `POST /v1/workspaces`
- `GET/PATCH /v1/workspaces/{workspace_id}`
- Workspace member and invitation operations
- Workspace usage, credits, and billing history

Existing workflow and API-key endpoints must resolve workspace context server-side and preserve compatible contracts where practical. Exact routes and schemas are implementation decisions that must be documented and tested before release.

The UI should provide a workspace switcher, organization settings, member/invitation management, API keys, usage/credits, and billing history. Personal Workspace remains the default, low-friction experience.

## Migration strategy

Migration is incremental, additive, backward-compatible, and evidence-gated:

1. **WS-01 — Foundation:** add workspace and membership schema; implement idempotent Personal Workspace provisioning; add nullable workspace ownership fields; backfill existing user-owned resources; reconcile counts, ownership, and orphan records.
2. **WS-02 — Access control:** implement memberships, invitations, role checks, RLS, FastAPI/Edge authorization, and cross-tenant tests. Reuse and verify PR #210; do not duplicate its behavior without identifying a gap.
3. **WS-03 — Billing and usage:** migrate wallet/order/payment/usage ownership to workspace; introduce ledger and atomic idempotent accounting; verify SePay webhook replay and reconciliation.
4. **WS-04 — Management UI:** expose workspace switching and organization management after stable APIs and authorization contracts exist.

For each phase:
- Capture pre-migration counts and ownership snapshots.
- Make migrations repeatable where possible and provide a documented rollback/recovery path.
- Keep legacy fields until reconciliation and production smoke tests pass.
- Do not delete or rewrite customer data as a shortcut.
- Deploy only after explicit approval and required checks.
- Record verified, failed, and unknown evidence separately.

## Acceptance criteria

- Existing individual customers continue to use their Personal Workspace without manual setup.
- Each user has exactly one Personal Workspace.
- A user can create or join multiple organizations.
- Authorized members can collaborate on shared organization workflows and records.
- Unauthorized users cannot read or mutate another workspace's data.
- API keys, quotas, usage, credits, and payments are isolated by workspace.
- Concurrent/retried credit consumption cannot double-spend or double-charge.
- Duplicate SePay webhook delivery does not duplicate credits or entitlements.
- Migration reconciliation accounts for all pre-existing records and preserves creator/actor attribution.
- Existing QR UI, API, SDK, and widget contracts do not regress.
- Production smoke tests pass before old ownership paths are retired.

## Consequences

**Benefits**
- Preserves a simple individual experience while enabling business collaboration.
- Establishes one consistent ownership boundary for data, access, and billing.
- Enables future internal AI-agent workspaces with separate identities and least-privilege roles.

**Costs and risks**
- Requires careful migration of existing resources and payment/usage records.
- RLS, API, and Edge Function policies must remain consistent.
- Membership lifecycle, invitation abuse, owner transfer, and billing concurrency require explicit tests and operational monitoring.

## Alternatives considered

1. **Keep user_id as the tenant boundary:** rejected because shared organization resources and billing become awkward and authorization logic is duplicated.
2. **Organization-only tenancy:** rejected because individual customers would be forced into unnecessary organization concepts and migration would be disruptive.
3. **Separate personal and organization schemas/services:** rejected because it duplicates logic and increases maintenance cost without a demonstrated need.
4. **Rewrite authentication or move away from Supabase/SePay:** rejected for this phase; the existing stack should be reused and gaps proven before replacement.

## Explicit non-goals

- No code implementation or production migration is included in this ADR.
- No changes to Supabase projects, RLS policies, secrets, Render services, SePay settings, customer data, or live balances are authorized by this document.
- No new microservice or repository split.
- No implicit system-wide API-key access.
