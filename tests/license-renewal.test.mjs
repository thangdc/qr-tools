// Offline: real Edge handler bodies with injected Supabase, environment and fetch.
// No network, credentials, payment gateway or email calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { dispatchLicenseEmail } from '../supabase/functions/_shared/dispatch-license-email.ts';
import { completeVerifiedQrPayment, paymentEvidence } from '../supabase/functions/_shared/verified-qr-payment.ts';
import { shouldPollCheckout, isConfirmedActivation, licenseDaysRemaining } from '../src/services/checkoutConfirmation.ts';

const env = { SUPABASE_URL: 'https://mock.invalid', SUPABASE_SECRET_KEYS: '{"default":"fake"}',
  SUPABASE_SERVICE_ROLE_KEY: 'fake', SEPAY_SECRET_KEY: 'fake-ipn', SEPAY_WEBHOOK_SECRET: 'fake-webhook', RESEND_API_KEY: 'fake-resend' };
const fakeOrder = () => ({ id: 'order-1', order_code: 'SAMPLE', product_code: 'vietsoft-qr', status: 'paid',
  plan: 'monthly', amount: 59000, email: 'mock@example.invalid', metadata: { licenseKey: 'FAKE', licenseExpiresAt: '2099-01-01' },
  license_email_sent_at: null, license_email_id: null, license_email_error: null });

function adminFor(order, { rpcError = false, updateError = false, outcome = "fulfilled", reason = "CONFIRMED" } = {}) {
  const updates = [], rpcs = [], rpcArgs = [];
  return { updates, rpcs, rpcArgs, from(table) {
    if (table === 'payment_transactions') {
      const tx = { select: () => tx, eq: () => tx, maybeSingle: async () => ({ data: { id: 'duplicate-tx' }, error: null }) };
      return tx;
    }
    assert.equal(table, 'orders');
    let values, filters = [];
    const query = {
      select: () => query,
      eq: (key, value) => { filters.push([key, value]); return query; },
      is: (key, value) => { filters.push([key, value]); return query; },
      maybeSingle: async () => ({ data: order, error: null }),
      update: (data) => { values = data; return query; },
      then: (resolve, reject) => Promise.resolve().then(() => {
        updates.push({ values, filters });
        if (updateError) return { error: { message: 'mock private error' } };
        if (filters.every(([key,value]) => order[key] === value)) Object.assign(order, values);
        return { error: null };
      }).then(resolve, reject),
    };
    return query;
  }, async rpc(name,args) { rpcs.push(name); rpcArgs.push(args); return { data: name === "complete_verified_qr_tools_payment" ? [{outcome,reason}] : [], error: rpcError ? { message: 'mock' } : null }; } };
}

function handler(slug, admin, fetchMock, overrides = {}) {
  let entry;
  const input = readFileSync(new URL('../supabase/functions/' + slug + '/index.ts', import.meta.url), 'utf8');
  // Substitute only the runtime imports; the actual deployed handler body is executed.
  const source = stripTypeScriptTypes(input.replace(/^import .*;$/gm, ''), { mode: 'transform' });
  const Deno = { serve: (f) => entry = f, env: { get: (key) => ({ ...env, ...overrides })[key] } };
  new Function('Deno', 'withSupabase', 'createClient', 'fetch', 'dispatchLicenseEmail', 'completeVerifiedQrPayment', 'console', source)(
    Deno, (opts, fn) => req => {
      // External BankHub does not send Supabase credentials. Model the
      // documented v1 wrapper contract; the handler still verifies HMAC.
      if (slug === 'sepay-webhook' && opts.auth !== 'none') return json({code:'MISSING_CREDENTIALS'},401);
      return fn(req, { supabaseAdmin: admin });
    }, () => admin, fetchMock,
    dispatchLicenseEmail, completeVerifiedQrPayment, { error: () => {} },
  );
  return entry;
}
const json = (value, status = 200) => Response.json(value, { status });
const mailReq = () => new Request('https://mock.invalid/send-license-email', {
  method: 'POST', body: JSON.stringify({ orderCode: 'SAMPLE' }) });
const ipnReq = (transaction = {}, order = {}, timestamp = undefined) => new Request('https://mock.invalid/sepay-ipn', {
  method: 'POST', headers: { 'X-Secret-Key': 'fake-ipn' },
  body: JSON.stringify({ timestamp, notification_type: 'ORDER_PAID', order: { order_invoice_number: 'SAMPLE', order_amount: 59000, order_status:'CAPTURED',order_currency:'VND',...order },
    transaction: { transaction_id: 'MOCK-TX', transaction_amount: 59000,transaction_type:'PAYMENT',transaction_status:'APPROVED',transaction_currency:'VND',...transaction } }) });

test('Gateway IPN dispatches license email only after successful payment RPC', async () => {
  const order = fakeOrder(), admin = adminFor(order);
  let emailCalls = 0;
  const ipn = handler('sepay-ipn', admin, async (url, req) => {
    assert.equal(admin.rpcs[0], 'complete_verified_qr_tools_payment');
    assert.equal(url, 'https://mock.invalid/functions/v1/send-license-email');
    assert.deepEqual(JSON.parse(req.body), { orderCode: 'SAMPLE' });
    emailCalls++; return json({ success: true });
  });
  assert.equal((await ipn(ipnReq())).status, 200);
  assert.equal(emailCalls, 1);
});
test('Gateway payment success remains success when email dispatch fails', async () => {
  const order = fakeOrder(), admin = adminFor(order);
  const ipn = handler('sepay-ipn', admin, async () => { throw new Error('private value'); });
  assert.equal((await ipn(ipnReq())).status, 200);
  assert.equal(order.license_email_error, 'EMAIL_DISPATCH_TRANSPORT');
  assert.equal(order.status, 'paid');
});
test('Gateway does not send mail after failed payment RPC or for API credit orders', async () => {
  const noMail = async () => assert.fail('email must not be called');
  const bad = adminFor(fakeOrder(), { rpcError: true });
  assert.equal((await handler('sepay-ipn', bad, noMail)(ipnReq())).status, 500);
  const credits = adminFor({ ...fakeOrder(), product_code: 'qr-tools-api-credits' });
  assert.equal((await handler('sepay-ipn', credits, noMail)(ipnReq())).status, 200);
  assert.deepEqual(credits.rpcs, ['complete_api_credit_order']);
});
test('Gateway rejects invalid auth without calling payment or email', async () => {
  const admin = adminFor(fakeOrder());
  const req = new Request('https://mock.invalid', { method: 'POST', body: '{}' });
  assert.equal((await handler('sepay-ipn', admin, async () => assert.fail())(req)).status, 401);
  assert.equal(admin.rpcs.length, 0);
});
async function webhookReq(fields={}) {
  const ts = Math.floor(Date.now()/1000);
  const body = JSON.stringify({ id: 'mock-tx', transferType: 'in', transferAmount: 59000, code: 'SAMPLE', ...fields });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SEPAY_WEBHOOK_SECRET), { name:'HMAC', hash:'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(ts+'.'+body));
  const signature = 'sha256='+Buffer.from(digest).toString('hex');
  return new Request('https://mock.invalid/webhook',{method:'POST',headers:{'X-SePay-Timestamp':String(ts),'X-SePay-Signature':signature},body});
}
test('Signed webhook fulfillment/review outcome controls email dispatch', async () => {
  for (const status of ['paid','pending']) {
    const order = {...fakeOrder(),status}, admin=adminFor(order,{outcome:status==='paid'?'fulfilled':'review_required'});
    let calls=0;
    const hook=handler('sepay-webhook',admin,async()=>{calls++;return json({},503)});
    assert.equal((await hook(await webhookReq())).status,200);
    assert.equal(calls,status==='paid'?1:0);
    assert.equal(order.license_email_error,status==='paid'?'EMAIL_DISPATCH_HTTP_503':null);
  }
});
test('Dispatch fallback cannot overwrite a more specific error or successful acknowledgment', async () => {
  for (const order of [{ ...fakeOrder(), license_email_error: 'EMAIL_PROVIDER_CONFIG' },
    { ...fakeOrder(), license_email_sent_at: '2026-01-01', license_email_id: 'ack' }]) {
    const before = { ...order }, admin = adminFor(order);
    const ipn = handler('sepay-ipn', admin, async () => json({}, 502));
    assert.equal((await ipn(ipnReq())).status, 200);
    assert.equal(order.license_email_error, before.license_email_error);
    assert.equal(order.license_email_id, before.license_email_id);
  }
});
test('Dispatch tracks missing/malformed configuration without making network call', async () => {
  for (const config of ['', 'invalid-json']) {
    const order = fakeOrder(), admin = adminFor(order);
    const ipn = handler('sepay-ipn', admin, async () => assert.fail(), { SUPABASE_SECRET_KEYS: config });
    assert.equal((await ipn(ipnReq())).status, 200);
    assert.equal(order.license_email_error, 'EMAIL_DISPATCH_CONFIG');
  }
});
test('Email provider acknowledgment is persisted, replay does not resend', async () => {
  const order = fakeOrder(), admin = adminFor(order);
  let calls = 0;
  const mail = handler('send-license-email', admin, async (url, req) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(req.headers['Idempotency-Key'], 'license-delivery/order-1');
    calls++; return json({ id: 'mock-ack' });
  });
  assert.equal((await mail(mailReq())).status, 200);
  assert.equal(order.license_email_id, 'mock-ack');
  assert.ok(order.license_email_sent_at);
  assert.equal(order.license_email_error, null);
  assert.equal((await (await mail(mailReq())).json()).alreadySent, true);
  assert.equal(calls, 1);
});
test('Email preflight failures are tracked, no provider call', async () => {
  const cases = [
    [{ metadata: {} }, {}, 'EMAIL_MISSING_LICENSE_DATA'],
    [{ email: '' }, {}, 'EMAIL_MISSING_RECIPIENT'],
    [{}, { RESEND_API_KEY: '' }, 'EMAIL_PROVIDER_CONFIG'],
  ];
  for (const [fields, overrides, expected] of cases) {
    const order = { ...fakeOrder(), ...fields }, admin = adminFor(order);
    const response = await handler('send-license-email', admin, async () => assert.fail(), overrides)(mailReq());
    assert.ok(response.status >= 400);
    assert.equal(order.license_email_error, expected);
    assert.equal(order.license_email_sent_at, null);
  }
});
test('Provider failure/missing ID/transport exception uses non-sensitive error codes', async () => {
  const cases = [
    [async () => json({ private: 'secret' }, 422), 'EMAIL_PROVIDER_HTTP_422'],
    [async () => json({}), 'EMAIL_PROVIDER_MISSING_ID'],
    [async () => { throw new Error('private'); }, 'EMAIL_PROVIDER_TRANSPORT'],
  ];
  for (const [request, expected] of cases) {
    const order = fakeOrder(), admin = adminFor(order);
    assert.equal((await handler('send-license-email', admin, request)(mailReq())).status, 502);
    assert.equal(order.license_email_error, expected);
    assert.equal(order.license_email_id, null);
  }
});
test('Provider acknowledgment with failed tracking is not reported as success', async () => {
  const order = fakeOrder(), admin = adminFor(order, { updateError: true });
  assert.equal((await handler('send-license-email', admin, async () => json({ id: 'ack' }))(mailReq())).status, 503);
  assert.equal(order.license_email_sent_at, null);
});
test('Checkout polling depends on pending session rather than current Pro entitlement', () => {
  assert.equal(shouldPollCheckout(true, true, 'SAMPLE', 'mock@example.invalid'), true);
  assert.equal(shouldPollCheckout(true, false, 'SAMPLE', 'mock@example.invalid'), false);
  assert.equal(shouldPollCheckout(false, true, 'SAMPLE', 'mock@example.invalid'), false);
  assert.equal(shouldPollCheckout(true, true, '', 'mock@example.invalid'), false);
});
test('Only successful non-expired activation with token can replace existing license', () => {
  const now = Date.parse('2026-12-22');
  assert.equal(isConfirmedActivation({ success: true, expiresAt: '2026-12-23', activationToken: 'mock' }, now), true);
  for (const result of [
    { success: false, expiresAt: '2026-12-23', activationToken: 'mock' },
    { success: true, expiresAt: '2026-12-21', activationToken: 'mock' },
    { success: true, expiresAt: '2026-12-23' },
    { success: true, expiresAt: 'invalid', activationToken: 'mock' },
  ]) assert.equal(isConfirmedActivation(result, now), false);
  assert.equal(licenseDaysRemaining('2026-12-25', now), 3);
  assert.equal(licenseDaysRemaining('2026-12-19', now), 0);
  assert.equal(licenseDaysRemaining(null, now), null);
});


// Actual order-status handler with controllable CAS interleavings.
// This is a database contract mock, not a live Postgres or SePay transaction.
function orderStatusAdmin({ state='pending', expiresAt='2000-01-01T00:00:00Z', concurrent,
    updateError=false, rereadError=false } = {}) {
  let row={ order_code:'SAMPLE',email:'mock@example.invalid',status:state,expires_at:expiresAt,
    metadata:state==='paid'?{licenseKey:'FAKE',licenseExpiresAt:'2099-01-01'}:{} };
  let reads=0, writes=0, affected=0;
  const db={
    get state(){return row?.status}, get reads(){return reads}, get writes(){return writes}, get affected(){return affected},
    // Mirrors the current complete_qr_tools_order state gate; SQL is not executed here.
    completePayment(){
      if(row.status!=='pending') return {error:'ORDER_NOT_PAYABLE'};
      row={...row,status:'paid',metadata:{licenseKey:'FAKE',licenseExpiresAt:'2099-01-01'}};
      return {error:null};
    },
    from(table){
      assert.equal(table,'orders');
      const filters=[];
      let values=null;
      const query={
        select(){return query},
        eq(key,value){filters.push(r=>r[key]===value); return query},
        lte(key,value){filters.push(r=>new Date(r[key])<=new Date(value)); return query},
        update(v){values=v;return query},
        async maybeSingle(){return execute()},
        then(resolve,reject){return execute().then(resolve,reject)}
      };
      async function execute(){
        if(values){
          writes++;
          if(updateError)return {data:null,error:{message:'private database detail'}};
          if(concurrent) {
            if(concurrent==='paid') db.completePayment();
            else if(concurrent==='cancelled') row={...row,status:'cancelled'};
            else if(concurrent==='extended') row={...row,expires_at:'2099-01-01'};
            else if(concurrent==='deleted') row=null;
          }
          if(row && filters.every(f=>f(row))) {row={...row,...values};affected++;return {data:{...row},error:null}}
          return {data:null,error:null};
        }
        reads++;
        if(reads>1 && rereadError) return {data:null,error:{message:'private database detail'}};
        return {data:row&&filters.every(f=>f(row))?{...row}:null,error:null};
      }
      return query;
    }
  };
  return db;
}

async function fetchMockOrderStatus(admin, {email='mock@example.invalid',orderCode='SAMPLE'}={}) {
  const entry=handler('order-status', admin, async()=>assert.fail('no external call'));
  const req=new Request('https://mock.invalid/order-status',{method:'POST',body:JSON.stringify({email,orderCode})});
  const response=await entry(req);
  return {http:response.status,body:await response.json()};
}

test('order status: concurrent payment wins expiry CAS and fresh license is returned', async()=>{
  const admin=orderStatusAdmin({concurrent:'paid'});
  const r=await fetchMockOrderStatus(admin);
  assert.equal(admin.state,'paid'); assert.equal(admin.affected,0);
  assert.equal(r.http,200); assert.equal(r.body.status,'paid'); assert.equal(r.body.licenseKey,'FAKE');
  assert.equal(r.body.expiresAt,'2099-01-01'); assert.equal(admin.reads,2);
});
test('order status: expiry CAS wins and existing payment state gate rejects subsequent payment', async()=>{
  const admin=orderStatusAdmin();
  const r=await fetchMockOrderStatus(admin);
  assert.equal(admin.state,'expired'); assert.equal(admin.affected,1);
  assert.equal(r.body.status,'expired'); assert.equal(r.body.licenseKey,undefined);
  assert.equal(admin.completePayment().error,'ORDER_NOT_PAYABLE');
});
test('order status: concurrent cancellation is returned from authoritative re-read', async()=>{
  const admin=orderStatusAdmin({concurrent:'cancelled'});
  const r=await fetchMockOrderStatus(admin);
  assert.equal(admin.affected,0); assert.equal(r.body.status,'cancelled'); assert.equal(r.body.licenseKey,undefined);
});
test('order status: concurrent extension is not expired using a stale deadline', async()=>{
  const admin=orderStatusAdmin({concurrent:'extended'});
  const r=await fetchMockOrderStatus(admin);
  assert.equal(admin.state,'pending'); assert.equal(admin.affected,0); assert.equal(r.body.status,'pending');
});
test('order status: failed expiry update never fabricates a terminal status', async()=>{
  const admin=orderStatusAdmin({updateError:true});
  const r=await fetchMockOrderStatus(admin);
  assert.equal(r.http,500); assert.equal(r.body.success,false); assert.equal(r.body.status,undefined);
  assert.equal(admin.state,'pending'); assert.ok(!JSON.stringify(r.body).includes('private database detail'));
});
test('order status: failed or missing authoritative re-read fails closed', async()=>{
  const bad=await fetchMockOrderStatus(orderStatusAdmin({concurrent:'paid',rereadError:true}));
  assert.equal(bad.http,500); assert.equal(bad.body.status,undefined);
  assert.ok(!JSON.stringify(bad.body).includes('private database detail'));
  const gone=await fetchMockOrderStatus(orderStatusAdmin({concurrent:'deleted'}));
  assert.equal(gone.http,404); assert.equal(gone.body.status,undefined);
});
test('order status: existing paid and unexpired pending paths remain unchanged', async()=>{
  const paid=orderStatusAdmin({state:'paid'}), pending=orderStatusAdmin({expiresAt:'2099-01-01'});
  const a=await fetchMockOrderStatus(paid,{email:' MOCK@example.invalid ',orderCode:' sample '});
  const b=await fetchMockOrderStatus(pending);
  assert.equal(a.body.status,'paid'); assert.equal(a.body.licenseKey,'FAKE'); assert.equal(paid.writes,0);
  assert.equal(b.body.status,'pending'); assert.equal(b.body.licenseKey,undefined); assert.equal(pending.writes,0);
  const wrong=await fetchMockOrderStatus(orderStatusAdmin(),{email:'wrong@example.invalid'});
  assert.equal(wrong.http,404); assert.equal(wrong.body.licenseKey,undefined);
});


test('SePay evidence parser accepts explicit timezone but refuses naive dates',()=>{
  assert.deepEqual(paymentEvidence('2026-12-28 09:30:00+07:00'),{at:'2026-12-28T02:30:00.000Z',kind:'transaction_date'});
  assert.deepEqual(paymentEvidence('2026-12-28 09:30:00'),{at:null,kind:'none'});
  assert.equal(paymentEvidence('2026-02-30T08:00:00Z').at,null);
  assert.equal(paymentEvidence('2026-12-28T09:00:00+14:10').at,null);
  assert.equal(paymentEvidence(null,1798423200).kind,'notification_bound');
  assert.equal(paymentEvidence(null,'not epoch').at,null);
});
test('Expired QR Gateway uses verified RPC and passes timestamp/amount/currency evidence',async()=>{
  const admin=adminFor({...fakeOrder(),status:'expired'});
  let mail=0;
  const hook=handler('sepay-ipn',admin,async()=>{mail++;return json({success:true})});
  const response=await hook(ipnReq({transaction_date:'2026-12-28T02:00:00Z'}));
  assert.equal(response.status,200); assert.equal(admin.rpcs[0],'complete_verified_qr_tools_payment');
  assert.equal(admin.rpcArgs[0].p_payment_evidence_at,'2026-12-28T02:00:00.000Z');
  assert.equal(admin.rpcArgs[0].p_evidence_kind,'transaction_date');
  assert.equal(admin.rpcArgs[0].p_currency,'VND'); assert.equal(admin.rpcArgs[0].p_transaction_amount,59000);
  assert.equal(mail,1);
});
test('Gateway reconciliation acknowledges durable review and never sends license email',async()=>{
  const admin=adminFor({...fakeOrder(),status:'expired'},{outcome:'review_required',reason:'PAYMENT_TIME_UNVERIFIED'});
  const r=await handler('sepay-ipn',admin,async()=>assert.fail('no mail'))(ipnReq({transaction_date:'2026-12-28 02:00:00'}));
  assert.equal(r.status,200); assert.equal((await r.json()).reviewRequired,true);
  assert.equal(admin.rpcArgs[0].p_payment_evidence_at,null); assert.equal(admin.rpcArgs[0].p_evidence_kind,'none');
});
test('Gateway rejects unconfirmed payment or missing/fractional transaction amount',async()=>{
  for(const tx of [{transaction_status:'FAILED'},{transaction_amount:undefined},{transaction_amount:'59000.5'}]){
    const admin=adminFor(fakeOrder());
    const r=await handler('sepay-ipn',admin,async()=>assert.fail('no mail'))(ipnReq(tx));
    assert.equal(r.status,400); assert.equal(admin.rpcs.length,0);
  }
});
test('Signed bank webhook passes authoritative evidence to QR RPC even if expired and prior receipt exists',async()=>{
  const admin=adminFor({...fakeOrder(),status:'expired'});
  let mail=0;
  const response=await handler('sepay-webhook',admin,async()=>{mail++;return json({success:true})})(await webhookReq({transactionDate:'2026-12-28T02:00:00Z',currency:'VND'}));
  assert.equal(response.status,200); assert.equal(admin.rpcs[0],'complete_verified_qr_tools_payment');
  assert.equal(admin.rpcArgs[0].p_provider,'sepay'); assert.equal(admin.rpcArgs[0].p_evidence_kind,'transaction_date');
  assert.equal(mail,1);
});
test('Unrecognized RPC outcome fails closed rather than ack or send mail',async()=>{
  const admin=adminFor(fakeOrder(),{outcome:'unknown'});
  const response=await handler('sepay-ipn',admin,async()=>assert.fail('no mail'))(ipnReq());
  assert.equal(response.status,500);
});

test('BankHub reaches method and HMAC guard without Supabase credentials', async()=>{
  const admin=adminFor(fakeOrder());
  const hook=handler('sepay-webhook',admin,async()=>assert.fail('no email'));
  const get=await hook(new Request('https://mock.invalid/webhook'));
  assert.equal(get.status,405);
  const rejected=await hook(new Request('https://mock.invalid/webhook',{method:'POST',body:'{}'}));
  assert.equal(rejected.status,401);
  assert.equal((await rejected.json()).message,'Invalid signature.');
  assert.equal(admin.rpcs.length,0);
  assert.equal(admin.updates.length,0);
});
