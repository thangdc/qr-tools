# ThangDC Ecosystem — Project Status

**Last updated:** 2026-12-19  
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

- [x] Inspect main HEAD and recent relevant PRs/commits (2026-12-19: #241/#242 merged; reviewed #243–#245).
- [x] Verify current Render API deploy and internal `/health` checks (2026-12-19: live deploy commit `e61e38f`; external public health and authenticated API smoke tests remain pending).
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

Historical snapshot from read-only Production catalog/code inspection on 2026-12-02; database counts and deployed Edge Function versions were not re-queried on 2026-12-19:
- 2 workflow definitions have owners from 2 distinct users; 0 workflow records.
- 4 API keys (2 active, 2 revoked), all customer mode and owned by one user; 0 system-mode keys.
- 0 API request logs, 0 credit wallets, and 0 API credit purchases.
- No workspace, workspace-membership, or immutable credit-ledger tables/columns exist.
- Existing API authorization is per-user (PR #210), not Organization-member authorization.
- Orders, payment transactions, and invoices have no typed user/workspace ownership columns; do not backfill by email alone.
- Payment idempotency constraints and row-locking completion/quota RPCs exist, but live duplicate-delivery/concurrency integration tests remain unverified. The active `sepay-webhook` and `sepay-ipn` callback paths record transaction rows differently; callback configuration and API-credit transaction logging remain `NEEDS_VERIFICATION`.
- Production `developer-api-keys` Edge Function is Active v3 and still has the settings drift tracked by Issue #233.

**Phase 0 status:** API key source/authorization and database invariants have been audited, but public API health, live scan/action execution, independent-origin widget behavior, and full customer billing flow remain `NEEDS_VERIFICATION`. Do not claim Phase 0 complete yet.

**Next as of 2026-12-19:** #241 and #242 are merged; review #243, the WS-01 dry-run inventory (#244), and the read-only public smoke checks (#245). Complete remaining safe production smoke tests before applying any workspace backfill. No Production migration or manual deployment is authorized by this status update.


## 2026-12-02 — Render monitoring connected

Historical Render inspection on 2026-12-02 (superseded for deploy state by the checkpoint below) is recorded in [multi-user readiness audit](docs/architecture/multi-user-workflow-readiness-audit.md):
- `qr-tools-api` and `qr-tools` are both live on commit `44c8a4000998121d3cef371bcd926d7816fa2370` (PR #239); latest build/deploy succeeded.
- API `/health` internal checks returned HTTP 200; no error-level logs were returned in the last 7 days.
- Render request logs and HTTP request/latency metrics returned no customer-request evidence in the queried window; do not interpret this as proof of zero traffic.
- No Render Postgres instance exists; Supabase remains the database provider.
- Render service auto-deploy was enabled from `main`; the later checkpoint records the actual live revision.

External custom-domain API health, authorized scan/action smoke tests, and independent-origin widget/CORS checks remain `NEEDS_VERIFICATION`. No Render configuration, environment variables, service settings, or deployments were changed during this audit.

## 2026-12-19 — API-key CI and Render checkpoint

- PR #241 merged into `main` at `dc2455d19a676c2070e4f83daec447a603b7dceb`; PR #242 merged at `e61e38f4431472d158ebf2cf0bc008a1ff75bcf6`.
- The #242 PostgreSQL 17 disposable fixture regression suite passed all 18 cases; Python, Deno, database contract and build CI succeeded before and after merge. The [main security run](https://github.com/thangdc/qr-tools/actions/runs/50452560696) passed, including the regression step; the [main build and Pages deployment](https://github.com/thangdc/qr-tools/actions/runs/50452560705) also succeeded. This is not a live Supabase assertion.
- Render records both `qr-tools` and `qr-tools-api` as live on `e61e38f` (automatic deploys completed at 06:08:14 and 06:08:27 UTC respectively). A read-only query returned 15 internal API health log entries, all HTTP 200, between 06:12:52 and 06:13:52 UTC; the error-level query since 06:08:27 UTC returned no entries. This sampled evidence is not an uptime or customer-traffic guarantee.
- Issue #233 remains open; no Edge Function deployment or new Supabase verification was performed in this review. Historical database counts and billing data remain dated 2026-12-02.
- Phase 0 stays `IN_PROGRESS`: public API/custom-domain health, authenticated scan/action, widget/CORS, live quota concurrency, and SePay callback/replay remain `NEEDS_VERIFICATION`. PRs #243–#245 remain open at the time of this checkpoint.

No Render configuration, deployment trigger, database, or production settings were changed by this update.
