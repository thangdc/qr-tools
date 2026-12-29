// Offline regression for the browser bootstrapping contract; no network or GA calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';

const source = readFileSync(new URL('../src/utils/analytics.ts', import.meta.url), 'utf8');
const js = stripTypeScriptTypes(source.replaceAll('import.meta.env', 'env').replaceAll('export function ', 'function '));

function harness({ hostname = 'qr.thangdc.com', env = {}, initial = [], ssr = false } = {}) {
  const scripts = [];
  const window = ssr ? undefined : { location: { hostname }, dataLayer: [...initial] };
  const document = {
    createElement(type) { assert.equal(type, 'script'); return {}; },
    head: { appendChild(script) { scripts.push({ ...script, queueAtAppend: window.dataLayer.map(x => Array.isArray(x) || typeof x.length === 'number' ? Array.from(x) : x) }); } },
  };
  const exports = new Function('window', 'document', 'env', js + '\nreturn { initAnalytics, trackEvent, trackPurchase };')(window, document, env);
  const queue = () => window?.dataLayer?.map(x => Array.isArray(x) || typeof x.length === 'number' ? Array.from(x) : x);
  return { ...exports, scripts, queue };
}

test('QR default loads migrated GTM once and queues commands before async load', () => {
  const h = harness();
  h.initAnalytics(); h.initAnalytics(); h.trackEvent('landing_cta_opened', { destination: 'checkin' });
  assert.equal(h.scripts.length, 1);
  assert.equal(h.scripts[0].src, 'https://www.googletagmanager.com/gtm.js?id=GTM-WFZ3C238');
  assert.equal(h.scripts[0].async, true);
  assert.equal(h.scripts[0].queueAtAppend[0][0], 'js');
  assert.deepEqual(h.scripts[0].queueAtAppend[1], ['set', { anonymize_ip: true }]);
  assert.equal(h.queue().filter(x => x[0] === 'config').length, 0, 'container configures destination once');
  assert.deepEqual(h.queue().at(-1), ['event','landing_cta_opened',{destination:'checkin'}]);
});

test('trackEvent can initialize without losing event and keeps existing data layer', () => {
  const initial = { event: 'existing' };
  const h = harness({ initial: [initial] });
  h.trackEvent('checkin_started', {count:3});
  assert.equal(h.scripts.length, 1);
  assert.equal(h.queue()[0], initial);
  assert.deepEqual(h.queue().at(-1), ['event','checkin_started',{count:3}]);
});

test('custom measurement does not silently use the QR container', () => {
  const h = harness({env:{VITE_GA_MEASUREMENT_ID:'G-OTHER123'}});
  h.trackEvent('qr_generate');
  assert.equal(h.scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-OTHER123');
  assert.deepEqual(h.queue().filter(x=>x[0]==='config'), [['config','G-OTHER123',{anonymize_ip:true,send_page_view:true}]]);
});

test('explicit valid container override does not emit a second config', () => {
  const h = harness({env:{VITE_GA_MEASUREMENT_ID:'G-OTHER123',VITE_GTM_CONTAINER_ID:'GTM-EXAMPLE1'}});
  h.initAnalytics();
  assert.equal(h.scripts[0].src, 'https://www.googletagmanager.com/gtm.js?id=GTM-EXAMPLE1');
  assert.equal(h.queue().filter(x=>x[0]==='config').length, 0);
});

test('invalid explicit container is fail closed', () => {
  const h = harness({env:{VITE_GTM_CONTAINER_ID:'https://wrong.invalid'}});
  h.trackEvent('qr_generate');
  assert.equal(h.scripts.length, 0);
  assert.deepEqual(h.queue(), []);
});

test('localhost, loopback, .local and SSR stay disabled', () => {
  for (const hostname of ['localhost','127.0.0.1','test.local']) {
    const h = harness({hostname}); h.initAnalytics(); h.trackEvent('qr_generate'); assert.equal(h.scripts.length, 0); assert.deepEqual(h.queue(), []);
  }
  const h = harness({ssr:true}); h.initAnalytics(); h.trackEvent('qr_generate'); assert.equal(h.scripts.length, 0);
});

test('purchase contract remains unchanged; only local queue, never a real transaction', () => {
  const h = harness(); h.trackPurchase({transactionId:'qa-offline', value:59000, plan:'monthly'});
  assert.deepEqual(h.queue().at(-1), ['event','purchase',{
    transaction_id:'qa-offline', value:59000, currency:'VND',
    items:[{item_id:'pro_monthly',item_name:'QR Tools Pro monthly',price:59000,quantity:1}],
  }]);
});
