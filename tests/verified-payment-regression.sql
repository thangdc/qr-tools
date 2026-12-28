-- Actual migration runs against the isolated fixture database before this file.
set role service_role;
do $$
declare r record; caught boolean := false;
begin
  select * into r from public.complete_verified_qr_tools_payment('ON-TIME','TX-ON',59000,'VND','sepay_gateway','sepay','ref',null,'none');
  assert r.outcome='fulfilled','received before expiry';
  select * into r from public.complete_verified_qr_tools_payment('DELAYED','TX-DELAY',59000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='fulfilled','pre-expiry payment after expiry';
  select * into r from public.complete_verified_qr_tools_payment('DELAYED','TX-DELAY',59000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='fulfilled' and r.reason='REPLAY','replayed callback';
  assert (select count(*) from public.fixture_licenses where order_code='DELAYED')=1,'one license';
  select * into r from public.complete_verified_qr_tools_payment('DELAYED','TX-SECOND',59000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='review_required' and r.reason='ORDER_ALREADY_PAID','second distinct payment to paid order';
  select * into r from public.complete_verified_qr_tools_payment('LATE','TX-LATE',59000,'VND','sepay_gateway','sepay','ref',now()-interval '5 min','transaction_date');
  assert r.outcome='review_required' and r.reason='PAYMENT_AFTER_EXPIRY','actual late money';
  select * into r from public.complete_verified_qr_tools_payment('LATE','TX-LATE',59000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='review_required','manual review is sticky on replay';
  assert (select count(*) from public.qr_payment_reconciliations where order_code='LATE')=1,'one reconciliation';
  select * into r from public.complete_verified_qr_tools_payment('AMBIG','TX-AMBIG',59000,'VND','sepay_gateway','sepay','ref',now()-interval '5 min','notification_bound');
  assert r.outcome='review_required' and r.reason='PAYMENT_TIME_UNVERIFIED','send time not payment time';
  select * into r from public.complete_verified_qr_tools_payment('NOTICE','TX-NOTICE',59000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','notification_bound');
  assert r.outcome='fulfilled','authenticated pre-expiry notification proves upper bound';
  select * into r from public.complete_verified_qr_tools_payment('CURRENCY','TX-CUR',59000,'USD','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='review_required' and r.reason='CURRENCY_MISMATCH';
  select * into r from public.complete_verified_qr_tools_payment('AMOUNT','TX-AMT',58000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='review_required' and r.reason='AMOUNT_MISMATCH';
  select * into r from public.complete_verified_qr_tools_payment('CANCELLED','TX-CAN',59000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='review_required' and r.reason='ORDER_NOT_PAYABLE';
  select * into r from public.complete_verified_qr_tools_payment('CONFLICT','TX-DELAY',59000,'VND','sepay','sepay','ref',null,'none');
  assert r.outcome='review_required' and r.reason='TRANSACTION_CONFLICT','cross-order identity conflict';
  begin
    perform 1 from public.complete_verified_qr_tools_payment('FAIL-COMPLETION','TX-FAIL',59000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  exception when others then
    assert sqlerrm='FIXTURE_FAILURE', sqlerrm; caught:=true;
  end;
  assert caught,'rollback test expected failure';
  assert (select status from public.orders where order_code='FAIL-COMPLETION')='expired','rollback reopened state';
  assert not exists(select 1 from public.payment_transactions where provider_transaction_id='TX-FAIL'),'rollback receipt';
  select * into r from public.complete_verified_qr_tools_payment('PENDING-LATE','TX-PENDING',59000,'VND','sepay_gateway','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='fulfilled','pending but deadline elapsed';
  select * into r from public.complete_verified_qr_tools_payment('BANK-LEGACY','TX-BANK',59000,null,'sepay','sepay','ref',null,'none');
  assert r.outcome='fulfilled','legacy in-time BankHub VND';
  select * into r from public.complete_verified_qr_tools_payment('BANK-UNKNOWN','TX-UNKNOWN',59000,null,'sepay','sepay','ref',now()-interval '15 min','transaction_date');
  assert r.outcome='review_required' and r.reason='CURRENCY_UNVERIFIED','late BankHub missing currency';
  assert not exists(select 1 from public.fixture_licenses where order_code in ('LATE','AMBIG','CURRENCY','AMOUNT','CANCELLED','CONFLICT','BANK-UNKNOWN')),'review cases do not grant license';
  assert not has_function_privilege('anon','public.complete_verified_qr_tools_payment(text,text,integer,text,text,text,text,timestamptz,text)','execute'),'anon execute denied';
  assert not has_function_privilege('authenticated','public.complete_verified_qr_tools_payment(text,text,integer,text,text,text,text,timestamptz,text)','execute'),'authenticated execute denied';
  assert not has_table_privilege('anon','public.qr_payment_reconciliations','select'),'review table denied';
  raise notice 'PASS: verified-payment SQL fixture interleaving, replay, review, rollback and permissions';
end $$;
reset role;
