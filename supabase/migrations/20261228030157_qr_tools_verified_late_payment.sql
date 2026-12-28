-- Verified QR Pro payments. Existing completion RPC keeps entitlement, invoice and term policy.
create table public.qr_payment_reconciliations (
  provider text not null check (provider in ('sepay_gateway','sepay')),
  transaction_id text not null,
  order_code text not null references public.orders(order_code),
  amount integer not null check (amount > 0),
  currency text,
  payment_evidence_at timestamptz,
  evidence_kind text not null,
  reason text not null,
  created_at timestamptz not null default now(),
  primary key (provider, transaction_id, order_code)
);
alter table public.qr_payment_reconciliations enable row level security;
revoke all on table public.qr_payment_reconciliations from public, anon, authenticated;
grant select, insert on table public.qr_payment_reconciliations to service_role;

create function public.complete_verified_qr_tools_payment(
  p_order_code text, p_transaction_id text, p_transaction_amount integer,
  p_currency text, p_provider text, p_payment_method text, p_payment_reference text,
  p_payment_evidence_at timestamptz, p_evidence_kind text
)
returns table(outcome text, reason text)
language plpgsql security invoker set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_code text := upper(trim(p_order_code));
  v_id text := trim(p_transaction_id);
  v_currency text := nullif(upper(trim(p_currency)), '');
  v_now timestamptz;
  v_kind text := coalesce(p_evidence_kind, 'none');
  v_reason text;
  v_existing_reason text;
  v_before_deadline boolean := false;
begin
  if v_code is null or v_code = '' or v_id is null or v_id = ''
    or length(v_id) > 256 or p_transaction_amount is null or p_transaction_amount <= 0
    or p_provider is null or p_provider not in ('sepay_gateway','sepay')
    or v_kind not in ('transaction_date','notification_bound','none') then
    raise exception 'INVALID_VERIFIED_PAYMENT';
  end if;
  -- Serialize transaction identity across callback routes; the legacy RPC
  -- also writes the sepay_gateway transaction namespace.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qr-payment:' || v_id, 0));
  select * into v_order from public.orders o where o.order_code = v_code for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.product_code <> 'vietsoft-qr' then raise exception 'PRODUCT_MISMATCH'; end if;
  v_now := clock_timestamp();

  select r.reason into v_existing_reason
  from public.qr_payment_reconciliations r
  where r.transaction_id = v_id and r.order_code = v_code order by r.created_at limit 1;
  if found then return query select 'review_required'::text, v_existing_reason; return; end if;
  if exists (
    select 1 from public.payment_transactions t
    where t.provider in ('sepay_gateway','sepay') and t.provider_transaction_id = v_id
      and (t.order_code <> v_code or t.amount <> p_transaction_amount)
  ) or exists (
    select 1 from public.qr_payment_reconciliations r where r.transaction_id = v_id and r.order_code <> v_code
  ) then
    v_reason := 'TRANSACTION_CONFLICT';
  elsif p_transaction_amount <> v_order.amount then
    v_reason := 'AMOUNT_MISMATCH';
  elsif v_currency is not null and v_currency <> v_order.currency then
    v_reason := 'CURRENCY_MISMATCH';
  elsif v_order.status = 'paid' then
    if coalesce(v_order.metadata->>'sepayTransactionId', '') = v_id
       and coalesce(v_order.metadata->>'licenseKey', '') <> '' then
      return query select 'fulfilled'::text, 'REPLAY'::text; return;
    end if;
    v_reason := 'ORDER_ALREADY_PAID';
  elsif v_order.status not in ('pending','expired') then
    v_reason := 'ORDER_NOT_PAYABLE';
  elsif v_order.expires_at is null then
    v_reason := 'MISSING_DEADLINE';
  else
    if p_payment_evidence_at is not null and v_kind <> 'none' then
      if p_payment_evidence_at < v_order.created_at or p_payment_evidence_at > v_now then
        v_reason := 'INVALID_PAYMENT_TIME';
      elsif p_payment_evidence_at <= v_order.expires_at then
        v_before_deadline := true;
      elsif v_kind = 'transaction_date' then
        v_reason := 'PAYMENT_AFTER_EXPIRY';
      end if;
    end if;
    -- Receipt of an authenticated paid event before expiry proves payment
    -- occurred no later than receipt; a send timestamp is only an upper bound.
    if v_reason is null and v_order.status = 'pending' and v_now <= v_order.expires_at then
      v_before_deadline := true;
    end if;
    if v_reason is null and not v_before_deadline then
      v_reason := 'PAYMENT_TIME_UNVERIFIED';
    end if;
    -- Keep legacy in-time VND BankHub handling (no currency field in its
    -- documented payload); require explicit currency for late fulfillment.
    if v_reason is null and v_currency is null and not (
      p_provider = 'sepay' and v_order.currency = 'VND' and v_order.status = 'pending'
      and v_now <= v_order.expires_at
    ) then
      v_reason := 'CURRENCY_UNVERIFIED';
    end if;
  end if;

  if v_reason is not null then
    insert into public.qr_payment_reconciliations
      (provider, transaction_id, order_code, amount, currency, payment_evidence_at, evidence_kind, reason)
    values (p_provider, v_id, v_code, p_transaction_amount, v_currency, p_payment_evidence_at, v_kind, v_reason)
    on conflict (provider, transaction_id, order_code) do nothing;
    return query select 'review_required'::text, v_reason; return;
  end if;

  -- Reopen expired only for verified in-time money, under the same row lock
  -- and SQL transaction; completion failure rolls back receipt and reopening.
  insert into public.payment_transactions
    (provider, provider_transaction_id, order_code, amount, transfer_type, content, raw_payload)
  values (p_provider, v_id, v_code, p_transaction_amount, 'in', p_payment_reference,
    jsonb_build_object('verifiedPayment', true, 'evidenceKind', v_kind, 'evidenceAt', p_payment_evidence_at))
  on conflict (provider, provider_transaction_id) do nothing;
  if not exists (
    select 1 from public.payment_transactions t
    where t.provider = p_provider and t.provider_transaction_id = v_id
      and t.order_code = v_code and t.amount = p_transaction_amount
  ) then raise exception 'PAYMENT_RECEIPT_CONFLICT'; end if;
  if v_order.status = 'expired' then
    update public.orders o set status = 'pending', updated_at = v_now where o.id = v_order.id and o.status = 'expired';
    if not found then raise exception 'ORDER_STATE_CHANGED'; end if;
  end if;
  perform 1 from public.complete_qr_tools_order(v_code, v_id, p_transaction_amount, p_payment_method, p_payment_reference);
  if not exists (
    select 1 from public.orders o where o.id = v_order.id and o.status = 'paid'
      and coalesce(o.metadata->>'licenseKey', '') <> ''
      and o.metadata->>'sepayTransactionId' = v_id
  ) then raise exception 'PAYMENT_COMPLETION_NOT_CONFIRMED'; end if;
  return query select 'fulfilled'::text, 'CONFIRMED'::text;
end;
$$;
revoke all on function public.complete_verified_qr_tools_payment(text,text,integer,text,text,text,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.complete_verified_qr_tools_payment(text,text,integer,text,text,text,text,timestamptz,text) to service_role;
