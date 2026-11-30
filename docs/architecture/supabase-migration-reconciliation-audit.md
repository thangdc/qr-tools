# Supabase Migration Reconciliation Audit

**Date:** 2026-11-30  
**Scope:** Read-only comparison of the repository migration files, Supabase migration history, and selected live database objects for the QR Tools Supabase project.

## Executive summary

The repository migration directory and Production migration history are not fully aligned.

- Repository `main` contains 19 SQL migration files.
- Production `supabase_migrations.schema_migrations` contains 17 application migration records.
- 14 repository files have SQL content matching a Production migration record after normalization (comments removed, case normalized, and whitespace collapsed).
- One repository file is incomplete relative to the SQL stored in Production migration history.
- Four repository files have no corresponding Production migration-history row.
- Two Production migration-history rows have no correctly corresponding source file in the repository.
- One additional repository file is misnamed/mis-versioned: its SQL matches a different Production migration record.

This document records observed drift and proposes a safe reconciliation sequence. It does **not** authorize applying migrations, changing Production, or modifying application code.

## Evidence and comparison method

The comparison used:

1. The 19 SQL files present on GitHub `main` at the time of audit.
2. All 17 application migration records from `supabase_migrations.schema_migrations`, including their stored `statements`.
3. Read-only inspection of relevant live tables, columns, policies, functions, grants, and Edge Function versions.

SQL matching was performed after normalization: SQL comments were removed, text was lowercased, and whitespace was collapsed. This is a content comparison aid, not a proof of semantic equivalence for arbitrary SQL.

No Production DDL/DML, migration application, Edge Function deployment, secret change, or repository SQL modification was performed as part of this audit.

## Findings

### 1. Repository files with matching Production migration content

14 repository files match SQL content stored in Production migration history after normalization.

The following mapping details are important:

- `20260927120000_create_qr_tools_orders_and_payments.sql` matches Production version `20260927063848` (`create_qr_tools_orders_and_payments`); timestamps differ.
- `20260927150000_sepay_gateway_order_completion.sql` matches Production version `20260927070801` (`sepay_gateway_order_completion`); timestamps differ.
- The three invoice migrations use exact matching versions and content:
  - `20260927094353_add_qr_tools_invoices.sql`
  - `20260927094400_add_invoice_document_type.sql`
  - `20260927094418_issue_qr_tools_invoices_on_payment.sql`
- `20261005020000_create_public_api_keys.sql` matches Production version `20261005083547`; timestamps differ.
- `20261005160000_add_api_request_logs.sql` matches Production version `20261005111403`; timestamps differ.
- `20261005170000_record_api_request.sql` matches Production version `20261005122844`; timestamps differ.
- `20261010100000_add_api_key_origin_and_usage_quotas.sql` matches Production version `20261010084832`; timestamps differ.
- `20261010120000_api_credit_wallets_and_sepay_purchases.sql` matches Production version `20261010135614`; timestamps differ.
- `20261010130000_harden_record_api_request_rpc_permissions.sql` matches Production version `20261010152352`; timestamps differ.
- `20261010170000_harden_consume_api_request_quota_rpc.sql` matches Production version `20261010153148`; timestamps differ.
- `20261010180000_add_workflow_tenant_ownership.sql` matches Production version `20261010155335`; timestamps differ.

There are 12 mappings where repository filename timestamps differ from Production migration versions. The invoice migration files are the three exact-version exceptions.

### 2. Repository file that is incomplete

`20261005120000_link_api_keys_to_developer_users.sql` does not contain the full SQL recorded in Production migration history for `20261005101827 link_api_keys_to_developer_users`.

- The repository file adds `user_id`, an index, and a SELECT policy.
- The Production migration-history statement also includes INSERT, UPDATE, and DELETE policies.
- The currently inspected live database has only the SELECT policy.

Therefore, three different representations disagree: the checked-in file, the historical SQL statement, and the live policy state. Do not blindly replace the file with the historical statement or apply missing policies. First determine the intended security model and whether the historical statements were subsequently changed or partially rolled back.

### 3. Four repository files without a Production migration-history row

The following files have no corresponding row among the 17 Production application migration records:

1. `20260928060000_fix_activate_license_reactivation.sql`
2. `20261005000000_add_workflow_persistence.sql`
3. `20261005010000_seed_equipment_maintenance_workflow.sql`
4. `20261130000000_add_license_email_tracking_columns.sql`

Read-only live-object checks found:

- The live function `public.activate_license_atomic(uuid,text,text)` exists, and its definition matches the reactivation logic represented by the first file.
- The live `workflow_definitions` and `workflow_records` tables exist, with columns consistent with the workflow persistence file. Both workflow definitions and the seed/test rows were identified as internal owner/test data; the user confirmed no customer currently uses workflows.
- The live `orders` table already has `license_email_sent_at timestamptz`, `license_email_id text`, and `license_email_error text`. The active `send-license-email` Edge Function reads these columns.

These observations establish that the corresponding live objects exist; they do not establish the exact deployment path or prove that these files were applied through the Supabase migration runner.

### 4. Two Production migration-history rows lack correctly corresponding repository source files

Production contains these migration records for which no correctly corresponding source file was found:

- `20260927075826 fix_complete_order_digest_schema`
- `20260928012407 harden_public_license_rpc_permissions`

Their SQL is retained in Production migration history and should be recovered verbatim into source control before any future migration-history repair is considered.

A related filename/content mismatch also exists:

- Repository file `20260928012500_harden_public_license_rpc_permissions.sql` contains SQL matching Production version `20260928012430 revoke_public_license_rpc_execution` (revoking execution from PUBLIC).
- It does not match Production version `20260928012407 harden_public_license_rpc_permissions` (revoking execution from anon and authenticated).

Thus the file name/version is incorrect for the SQL it contains, while the source for Production version `20260928012407` remains missing.

### 5. License email tracking columns: provenance is unverified

The live `orders` table has the three license-email tracking columns listed above, and the active email-delivery Edge Function depends on them. However:

- No Production migration-history statement contains SQL creating these columns.
- Repository/PR history reviewed during the audit did not identify an earlier SQL migration that creates them.
- The possibility that they were added by direct SQL through MCP and later synchronized into Edge Function source is plausible, but cannot be proven from the available evidence.

The repository now contains `20261130000000_add_license_email_tracking_columns.sql` as an additive reconciliation migration using `ADD COLUMN IF NOT EXISTS`. It was added to source control only; it was **not** applied to Production. Since the columns already exist in Production, this file must not be treated as evidence that Production ran this migration.

## Relevant live-state observations

- No Workspace, Organization, or Membership tables or `workspace_id` ownership columns were found in the inspected application schema.
- RLS was enabled on all inspected public application tables.
- No public triggers were found in the inspected catalog query.
- The inspected application RPC functions were executable by `service_role`, not by `anon` or `authenticated`.
- The workflow tables had no public RLS policies in the inspected state; their current access path appears to be service-role/backend controlled and requires explicit verification before workspace authorization changes.
- Historical orders, payments, and invoices should not be automatically assigned to a workspace based only on email or current Auth users. Their ownership must be reconciled independently before any data migration.

These are point-in-time observations from the audit, not a guarantee that no out-of-band changes occur later.

## Recommended reconciliation plan

### Phase A — Preserve evidence and restore source history

1. Keep this audit and the existing Production migration history as evidence.
2. Recover the exact SQL for Production-only records `20260927075826` and `20260928012407` into clearly named source files, preserving the original SQL and documenting their actual Production versions.
3. Correct the misleading mapping for `20260928012500_harden_public_license_rpc_permissions.sql`: determine whether to rename it to represent `20260928012430 revoke_public_license_rpc_execution` or preserve the existing path with an explicit correction note. Do not create a second migration that repeats already-applied SQL.
4. Resolve the API-key policy discrepancy by comparing the historical statement, current live policies, grants, and intended backend access. Do not add policies simply to make the live schema resemble historical SQL.
5. Keep the four files with no migration-history row explicitly classified as **source-only / provenance unverified** until their origin and deployment path are established.

### Phase B — Establish a verified baseline

1. Capture a fresh read-only snapshot of migration versions, live schema, policies, grants, functions, and relevant Edge Function versions immediately before any implementation.
2. Compare the snapshot with the reconciled repository source.
3. Identify any intentional direct-SQL changes and record their provenance as unknown when it cannot be established.
4. Define and test a repeatable drift-check procedure for future releases.

### Phase C — Only after separate approval

1. Prepare a migration-history/source reconciliation proposal with exact file-to-version mapping.
2. Review the proposal for duplicate execution, ordering issues, and security-policy changes.
3. Run validation in a non-production environment.
4. Obtain explicit approval before any Production migration, SQL mutation, Edge Function deployment, or application-code change.

## Explicit non-actions and safety boundary

This audit and its documentation do not:

- Apply, repair, mark, or delete any Supabase migration-history row.
- Execute SQL DDL or DML in Production.
- Change RLS policies, grants, triggers, functions, or table schemas.
- Deploy or modify Edge Functions.
- Change secrets, Auth settings, or project configuration.
- Start WS-01 workspace implementation.

Any of those actions requires a separate, explicit approval.

## Production migration history observed

The 17 application migration versions observed during the audit:

1. `20260927063848 create_qr_tools_orders_and_payments`
2. `20260927070801 sepay_gateway_order_completion`
3. `20260927075826 fix_complete_order_digest_schema`
4. `20260927094353 add_qr_tools_invoices`
5. `20260927094400 add_invoice_document_type`
6. `20260927094418 issue_qr_tools_invoices_on_payment`
7. `20260928012407 harden_public_license_rpc_permissions`
8. `20260928012430 revoke_public_license_rpc_execution`
9. `20261005083547 create_public_api_keys`
10. `20261005101827 link_api_keys_to_developer_users`
11. `20261005111403 add_api_request_logs`
12. `20261005122844 record_api_request`
13. `20261010084832 add_api_key_origin_and_usage_quotas`
14. `20261010135614 api_credit_wallets_and_sepay_purchases`
15. `20261010152352 harden_record_api_request_rpc_permissions`
16. `20261010153148 harden_consume_api_request_quota_rpc`
17. `20261010155335 add_workflow_tenant_ownership`
