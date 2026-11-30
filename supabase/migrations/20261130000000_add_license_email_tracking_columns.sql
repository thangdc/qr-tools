-- Schema reconciliation for columns present in Production and used by
-- supabase/functions/send-license-email. They may already exist in environments
-- where the original schema change was applied directly through MCP/SQL Editor.
alter table public.orders
  add column if not exists license_email_sent_at timestamptz,
  add column if not exists license_email_id text,
  add column if not exists license_email_error text;
