create sequence if not exists public.qr_tools_invoice_seq;

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id),
  invoice_number text not null unique,
  product_code text not null,
  product_name text not null,
  plan text not null,
  customer_email text not null,
  customer_name text,
  customer_company text,
  customer_tax_code text,
  customer_address text,
  subtotal integer not null,
  tax_rate numeric(5,2),
  tax_amount integer not null default 0,
  total integer not null,
  currency text not null default 'VND',
  payment_method text not null,
  payment_reference text,
  issued_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists invoices_customer_email_idx on public.invoices(customer_email);
create index if not exists invoices_issued_at_idx on public.invoices(issued_at desc);

alter table public.invoices enable row level security;
