-- Isolated CI fixture. No Supabase project, gateway, credentials or real orders.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create table public.orders (
 id bigint generated always as identity primary key, order_code text unique not null,
 product_code text not null default 'vietsoft-qr', amount integer not null default 59000,
 currency text not null default 'VND', status text not null, created_at timestamptz not null,
 updated_at timestamptz not null default now(), expires_at timestamptz, metadata jsonb not null default '{}'::jsonb
);
create table public.payment_transactions (
 provider text not null, provider_transaction_id text not null, order_code text not null references public.orders(order_code),
 amount integer not null, transfer_type text, content text, raw_payload jsonb, unique(provider,provider_transaction_id)
);
create table public.fixture_licenses (order_code text primary key, license_key text not null);
-- Mock existing RPC: same row-lock/payable-state/idempotence contract; no live license issuance function.
create function public.complete_qr_tools_order(p_order_code text,p_transaction_id text,p_transaction_amount integer,p_payment_method text,p_payment_reference text)
returns table(license_key text,license_expires_at timestamptz) language plpgsql set search_path='' as $$
declare o public.orders%rowtype;
begin
  select * into o from public.orders where order_code=p_order_code for update;
  if o.status='paid' then return query select o.metadata->>'licenseKey',now()+interval '31 days'; return; end if;
  if o.status<>'pending' then raise exception 'ORDER_NOT_PAYABLE'; end if;
  if o.amount<>p_transaction_amount then raise exception 'AMOUNT_MISMATCH'; end if;
  if o.order_code='FAIL-COMPLETION' then raise exception 'FIXTURE_FAILURE'; end if;
  if o.order_code like 'CONCURRENT-%' then perform pg_catalog.pg_sleep(0.3); end if;
  insert into public.fixture_licenses values(o.order_code,'TEST-'||o.order_code);
  update public.orders set status='paid',metadata=jsonb_build_object('licenseKey','TEST-'||o.order_code,'sepayTransactionId',p_transaction_id) where id=o.id;
  insert into public.payment_transactions values('sepay_gateway',p_transaction_id,o.order_code,p_transaction_amount,'in',p_payment_reference,'{}'::jsonb)
    on conflict(provider,provider_transaction_id) do nothing;
  return query select 'TEST-'||o.order_code,now()+interval '31 days';
end; $$;
revoke execute on function public.complete_qr_tools_order(text,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.complete_qr_tools_order(text,text,integer,text,text) to service_role;
grant usage on schema public to service_role;
grant select,insert,update on public.orders,public.payment_transactions,public.fixture_licenses to service_role;
insert into public.orders(order_code,status,created_at,expires_at)
select code,status,now()-interval '60 min',now()+expires
from (values
 ('ON-TIME','pending',interval '30 min'),
 ('DELAYED','expired',interval '-10 min'),('LATE','expired',interval '-10 min'),
 ('AMBIG','expired',interval '-10 min'),('NOTICE','expired',interval '-10 min'),
 ('CURRENCY','expired',interval '-10 min'),('AMOUNT','expired',interval '-10 min'),
 ('CANCELLED','cancelled',interval '-10 min'),('CONFLICT','pending',interval '30 min'),
 ('FAIL-COMPLETION','expired',interval '-10 min'),('PENDING-LATE','pending',interval '-10 min'),
 ('BANK-LEGACY','pending',interval '30 min'),('BANK-UNKNOWN','expired',interval '-10 min'),
 ('CONCURRENT-A','expired',interval '-10 min'),('CONCURRENT-B','expired',interval '-10 min')
) x(code,status,expires);
