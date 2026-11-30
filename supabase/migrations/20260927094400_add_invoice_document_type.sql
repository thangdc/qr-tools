alter table public.invoices add column if not exists document_type text not null default 'payment_receipt';
