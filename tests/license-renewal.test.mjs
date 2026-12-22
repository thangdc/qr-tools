// Offline: real Edge handler bodies with injected Supabase, environment and fetch.
// No network, credentials, payment gateway or email calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { dispatchLicenseEmail } from '../supabase/functions/_shared/dispatch-license-email.ts';
import { shouldPollCheckout, isConfirmedActivation, licenseDaysRemaining } from '../src/services/checkoutConfirmation.ts';

const env = { SUPABASE_URL: 'https://mock.invalid', SUPABASE_SECRET_KEYS: '{"default":"fake"}',
  SUPABASE_SERVICE_ROLE_KEY: 'fake', SEPAY_SECRET_KEY: 'fake-ipn', SEPAY_WEBHOOK_SECRET: 'fake-webhook', RESEND_API_KEY: 'fake-resend' };
const fakeOrder = () => ({ id: 'order-1', order_code: 'SAMPLE', product_code: 'vietsoft-qr', status: 'paid',
  plan: 'monthly', amount: 59000, email: 'mock@example.invalid', metadata: { licenseKey: 'FAKE', licenseExpiresAt: '2099-01-01' },
  license_email_sent_at: null, license_email_id: null, license_email_error: null });

function adminFor(order, { rpcError = false, updateError = false } = {}) {
  const updates = [], rpcs = [];
  return { updates, rpcs, from(table) {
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
  }, async rpc(name) { rpcs.push(name); return { data: [], error: rpcError ? { message: 'mock' } : null }; } };
}

function handler(slug, admin, fetchMock, overrides = {}) {
  let entry;
  const input = readFileSync(new URL('../supabase/functions/' + slug + '/index.ts', import.meta.url), 'utf8');
  // Substitute only the runtime imports; the actual deployed handler body is executed.
  const source = stripTypeScriptTypes(input.replace(/^import .*;$/gm, ''), { mode: 'transform' });
  const Deno = { serve: (f) => entry = f, env: { get: (key) => ({ ...env, ...overrides })[key] } };
  new Function('Deno', 'withSupabase', 'createClient', 'fetch', 'dispatchLicenseEmail', 'console', source)(
    Deno, (_opts, fn) => req => fn(req, { supabaseAdmin: admin }), () => admin, fetchMock,
    dispatchLicenseEmail, { error: () => {} },
  );
  return entry;
}
const json = (value, status = 200) => Response.json(value, { status });
const mailReq = () => new Request('https://mock.invalid/send-license-email', {
  method: 'POST', body: JSON.stringify({ orderCode: 'SAMPLE' }) });
const ipnReq = () => new Request('https://mock.invalid/sepay-ipn', {
  method: 'POST', headers: { 'X-Secret-Key': 'fake-ipn' },
  body: JSON.stringify({ notification_type: 'ORDER_PAID', order: { order_invoice_number: 'SAMPLE', order_amount: 59000 },
    transaction: { transaction_id: 'MOCK-TX', transaction_amount: 59000 } }) });

test('Gateway IPN dispatches license email only after successful payment RPC', async () => {
  const order = fakeOrder(), admin = adminFor(order);
  let emailCalls = 0;
  const ipn = handler('sepay-ipn', admin, async (url, req) => {
    assert.equal(admin.rpcs[0], 'complete_qr_tools_order');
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
async function webhookReq() {
  const ts = Math.floor(Date.now()/1000);
  const body = JSON.stringify({ id: 'mock-tx', transferType: 'in', transferAmount: 59000, code: 'SAMPLE' });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SEPAY_WEBHOOK_SECRET), { name:'HMAC', hash:'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(ts+'.'+body));
  const signature = 'sha256='+Buffer.from(digest).toString('hex');
  return new Request('https://mock.invalid/webhook',{method:'POST',headers:{'X-SePay-Timestamp':String(ts),'X-SePay-Signature':signature},body});
}
test('Signed webhook replay dispatches only for paid QR orders', async () => {
  for (const status of ['paid','pending']) {
    const order = {...fakeOrder(),status}, admin=adminFor(order);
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
