# ThangDC Ecosystem — Project Status

**Last updated:** 2026-10-11  
**Status vocabulary:** `DONE_VERIFIED`, `IN_PROGRESS`, `OPEN`, `NEEDS_VERIFICATION`, `NOT_STARTED`, `BLOCKED`.

> This file is a handoff checkpoint, not a substitute for checking the repository, CI, and production. Historical statements must be re-verified before acting on them.

## Current focus

**Phase 0 — Verify and stabilize existing platform.**

Do not start multiple new AI tools before confirming the shared platform and widget behavior. Do not redo completed work without checking evidence.

## Recorded implementation context

| Area | Recorded state | Current confidence |
|---|---|---|
| Repository | `thangdc/qr-tools`, default branch `main` | Verified through GitHub metadata on 2026-10-11 |
| FastAPI API | `api.thangdc.com`; `POST /v1/scan` reported working | NEEDS_VERIFICATION in production |
| Action execution | `POST /v1/actions/execute` in API | NEEDS_VERIFICATION in production |
| API keys and quotas | Hashes, status/expiry, origin restrictions, rate limits, daily/monthly quotas recorded | NEEDS_VERIFICATION against current production DB/config |
| Tenant authorization | PR #210 merged into main; workflow ownership and explicit customer/system access modes added | Code change recorded; production migration/key/workflow mapping NEEDS_VERIFICATION |
| Client widget | Equipment-maintenance workflow reuse implemented in prior PRs | NEEDS_VERIFICATION end-to-end |
| Widget CORS | OPTIONS once returned 400 while POST returned 200 | Historical issue; retest before opening a bug |
| Widget bundle | `process is not defined` at `client.js:31` after PR #168 was reported | Historical issue; retest before opening a bug |
| Blogger key | Allowed origins `thangdc.com`, `www.thangdc.com`; 10/min, 500/day, 10,000/month recorded | NEEDS_VERIFICATION in database and live request |
| Blogger demo | End-to-end public demo was not verified in last recorded status | NEEDS_VERIFICATION |

## Phase 0 checklist

- [ ] Inspect main HEAD and recent relevant PRs/commits.
- [x] Verify current Render API deploy and internal `/health` checks (live deploy commit `44c8a400`; external authenticated API smoke tests remain pending).
- [ ] Test scan with a valid authorized key and expected workflow.
- [ ] Test action execution and unauthorized workflow access.
- [ ] Inspect production migration status for tenant ownership.
- [ ] Inventory existing API keys and verify explicit access mode; never infer system access from missing user ID.
- [ ] Confirm workflow ownership mappings before enabling tenant enforcement for existing customer flows.
- [ ] Verify rate limit, daily quota, monthly quota, origin restriction, expiry, and revocation.
- [ ] Test widget on an independent origin and inspect CORS preflight, bundle console errors, scanning, printing, export, and workflow continuation.
- [ ] Verify Blogger integration end-to-end without exposing a secret key.
- [ ] Record test evidence, remaining bugs, and next task.

## Backlog after Phase 0

1. Phase 1 — Standardize tool contracts, error schema, versioning, file limits, usage metering, and integration/security tests.
2. Phase 2 — Data Transformer MVP.
3. Phase 3 — Image & Document Extractor (OCR) MVP.
4. Phase 4 — Webhook/API Connector.
5. Phase 5 — Minimal sequential Workflow Runner.
6. Phase 6 — Speech-to-Text, object counting, license plate recognition, face verification; one service at a time.
7. Phase 7 — Pricing, usage-based quotas, monetization, and adoption tracking.

## Current blockers

No blocker has been newly confirmed by this documentation PR. Historical widget and deployment issues remain `NEEDS_VERIFICATION` until retested.

## Update log

- 2026-10-11: Initial status checkpoint drafted from the available project context. Production state and old issues intentionally marked for verification.


## 2026-12-02 — Verified multi-user readiness audit

See [Multi-user workflow and billing readiness audit](docs/architecture/multi-user-workflow-readiness-audit.md).

Verified from read-only Production catalog/code inspection:
- 2 workflow definitions have owners from 2 distinct users; 0 workflow records.
- 4 API keys (2 active, 2 revoked), all customer mode and owned by one user; 0 system-mode keys.
- 0 API request logs, 0 credit wallets, and 0 API credit purchases.
- No workspace, workspace-membership, or immutable credit-ledger tables/columns exist.
- Existing API authorization is per-user (PR #210), not Organization-member authorization.
- Orders, payment transactions, and invoices have no typed user/workspace ownership columns; do not backfill by email alone.
- Payment idempotency constraints and row-locking completion/quota RPCs exist, but live duplicate-delivery/concurrency integration tests remain unverified. The active `sepay-webhook` and `sepay-ipn` callback paths record transaction rows differently; callback configuration and API-credit transaction logging remain `NEEDS_VERIFICATION`.
- Production `developer-api-keys` Edge Function is Active v3 and still has the settings drift tracked by Issue #233.

**Phase 0 status:** API key source/authorization and database invariants have been audited, but public API health, live scan/action execution, independent-origin widget behavior, and full customer billing flow remain `NEEDS_VERIFICATION`. Do not claim Phase 0 complete yet.

**Next:** finish PRs #241/#242, complete the remaining safe production smoke tests, then prepare WS-01 as a dry-run design/backfill plan. No Production migration or deployment is authorized by this status update.


## 2026-12-02 — Render monitoring connected

Read-only Render inspection is recorded in [multi-user readiness audit](docs/architecture/multi-user-workflow-readiness-audit.md):
- `qr-tools-api` and `qr-tools` are both live on commit `44c8a4000998121d3cef371bcd926d7816fa2370` (PR #239); latest build/deploy succeeded.
- API `/health` internal checks returned HTTP 200; no error-level logs were returned in the last 7 days.
- Render request logs and HTTP request/latency metrics returned no customer-request evidence in the queried window; do not interpret this as proof of zero traffic.
- No Render Postgres instance exists; Supabase remains the database provider.
- Render service auto-deploy is enabled from `main`. PRs #240–#244 are not live until merged and deployed.

External custom-domain API health, authorized scan/action smoke tests, and independent-origin widget/CORS checks remain `NEEDS_VERIFICATION`. No Render configuration, environment variables, service settings, or deployments were changed during this audit.
