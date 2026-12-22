// Run with CHROME_PATH pointing to Chrome. Uses a real React component but
// substitutes the revenue, analytics, and translation modules at bundle time.
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const chrome = process.env.CHROME_PATH;
if (!chrome) throw new Error('Set CHROME_PATH for this offline browser test.');
const folder = mkdtempSync(join(tmpdir(), 'qr-renewal-mock-'));
try {
  const entry = join(folder, 'test.html');
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), sourcefile: 'renewal-mock.tsx', loader: 'tsx', contents: `
      import React, { useState, useCallback } from 'react';
      import { createRoot } from 'react-dom/client';
      import { ProModal } from './src/components/ProModal';
      const mock = window.mock = { orders: 0, polls: 0, activations: 0, fail: false, purchases: 0 };
      const oldExpiry = new Date(Date.now()+3*86400000).toISOString();
      const newExpiry = new Date(Date.now()+31*86400000).toISOString();
      function seed() {
        localStorage.clear();
        localStorage.setItem('qr_tools_license_email','sample@example.invalid');
        localStorage.setItem('qr_tools_license_key','OLD');
        localStorage.setItem('qr_tools_activation_token','OLD-TOKEN');
        localStorage.setItem('qr_tools_pro_expires_at',oldExpiry);
      }
      mock.oldExpiry = oldExpiry; mock.newExpiry = newExpiry;
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      async function waitFor(predicate, text) {
        for (let i=0;i<100;i++){ if(predicate()) return; await sleep(100); }
        throw new Error(text);
      }
      function button(text){ return [...document.querySelectorAll('button')].find(b => b.textContent.trim()===text); }
      const click = (label) => { const b = button(label); if(!b || b.disabled) throw new Error('not clickable: '+label); b.click(); };
      const checks = [];
      const check = (ok, name) => { if(!ok) throw new Error(name); checks.push(name); };
      let setModal;
      function App({active}) {
        const [pro, setPro] = useState(active), [open, setOpen] = useState(true);
        const toggle = useCallback(v => setPro(v), []);
        setModal = setOpen;
        return <ProModal isOpen={open} isPro={pro} onTogglePro={toggle} onClose={()=>setOpen(false)} />;
      }
      const host = document.getElementById('app');
      async function run(){
        seed();
        let root=createRoot(host); root.render(<App active={true}/>);
        await waitFor(()=>button('Renew Pro'),'Active Pro screen missing');
        check(document.body.textContent.includes('Pro expires soon.'),'Near-expiry warning');
        click('Renew Pro');
        await waitFor(()=>button('Renew with SePay'),'Renew checkout button missing');
        check(document.body.textContent.includes('does not roll over'),'Renewal timing disclosure');
        mock.fail=true;
        click('Renew with SePay');
        await waitFor(()=>mock.activations===1 && document.body.textContent.includes('do not pay again'),'Active Pro did not poll or show failure');
        check(mock.polls===1 && mock.orders===1,'Active license renewal polls new order');
        check(button('Create new order / Pay again')?.disabled && JSON.parse(localStorage.getItem('qr_tools_checkout_session')).paidConfirmed,'Known paid order blocks duplicate checkout and persists recovery');
        check(localStorage.getItem('qr_tools_license_key')==='OLD' && localStorage.getItem('qr_tools_activation_token')==='OLD-TOKEN','Failed renewal preserves old entitlement');
        mock.fail=false;
        await waitFor(()=>localStorage.getItem('qr_tools_license_key')==='NEW' && button('Renew Pro'),'Renewal retry did not activate');
        check(localStorage.getItem('qr_tools_activation_token')==='NEW-TOKEN' && mock.purchases===1 && !localStorage.getItem('qr_tools_checkout_session'),'Successful retry replaces entitlement and clears order once');
        const before=mock.polls; await sleep(4500);
        check(mock.polls===before,'Polling stops after success');
        root.unmount(); seed();
        localStorage.setItem('qr_tools_checkout_session', JSON.stringify({email:'sample@example.invalid',orderCode:'RESTORE',amount:59000,plan:'monthly',startedAt:Date.now()-11*60*1000,paidConfirmed:true}));
        mock.fail=true; root=createRoot(host); root.render(<App active={true}/>);
        await waitFor(()=>mock.polls>before && document.body.textContent.includes('do not pay again'),'Resumed renewal did not poll');
        check(document.body.textContent.includes('RESTORE'),'Paid renewal resumes after reopen past polling timeout');
        root.unmount(); seed(); mock.fail=false;
        root=createRoot(host); root.render(<App active={false}/>);
        await waitFor(()=>button('Renew with SePay'),'Expired account checkout missing');
        check(document.querySelector('input[type=email]').value==='sample@example.invalid','Expired license retains email');
        click('Renew with SePay');
        await waitFor(()=>localStorage.getItem('qr_tools_license_key')==='NEW' && button('Renew Pro'),'Expired checkout failed');
        check(mock.orders===2 && mock.purchases===2,'Expired Pro renews via mock checkout');
        document.getElementById('result').textContent='PASS '+JSON.stringify(checks);
        root.unmount();
      }
      run().catch(e=>{document.getElementById('result').textContent='FAIL '+e.message;});
    ` },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    plugins: [{ name: 'offline-mocks', setup(b) {
      b.onResolve({ filter: /(?:\.\.\/services\/revenueService|\.\.\/i18n|\.\.\/utils\/analytics)$/ }, args => ({ path: args.path, namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, args => {
        if (args.path.endsWith('i18n')) return { contents: 'const tx=(_v,en)=>en; export const useLanguage=()=>({tx});' };
        if (args.path.endsWith('analytics')) return { contents: 'export const trackEvent=()=>{}; export const trackPurchase=()=>{window.mock.purchases++};' };
        return { contents: `
          export const getDeviceId=()=> 'MOCK-DEVICE';
          export const createProOrder=async()=>{window.mock.orders++; return {success:true,orderCode:'MOCK-'+window.mock.orders,amount:59000,checkoutEndpoint:'https://mock.invalid',checkoutFields:{fake:'yes'}}};
          export const submitSePayCheckout=()=>({});
          export const getOrderStatus=async()=>{window.mock.polls++; return {success:true,status:'paid',licenseKey:'NEW'}};
          export const activateProLicense=async()=>{window.mock.activations++; return window.mock.fail?{success:false}:{success:true,expiresAt:window.mock.newExpiry,activationToken:'NEW-TOKEN',activeDevices:1,maxDevices:2}};
          export const validateProLicense=async(_email,_id,token)=>({success:true,expiresAt:token==='NEW-TOKEN'?window.mock.newExpiry:window.mock.oldExpiry,activeDevices:1,maxDevices:2});
          export const getInvoice=async()=>({success:false}); export const deactivateProLicense=async()=>({success:false});
        ` };
      });
    } }],
  });
  writeFileSync(entry, '<!doctype html><html><body><div id="app"></div><pre id="result">RUNNING</pre><script>' +
    bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script></body></html>');
  const run = spawnSync(resolve(chrome), ['--headless','--disable-gpu','--disable-background-networking','--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+join(folder,'profile'),
    '--virtual-time-budget=40000','--dump-dom',pathToFileURL(entry).href], { encoding:'utf8', timeout:60000, maxBuffer:8*1024*1024 });
  const result = run.stdout?.match(/<pre id="result">([^<]*)<\/pre>/)?.[1];
  console.log(result || run.stderr?.slice(-2000) || 'No DOM result');
  assert.equal(run.status, 0);
  assert.ok(result?.startsWith('PASS '), result || 'Browser test did not complete');
} finally { try { rmSync(folder,{recursive:true,force:true,maxRetries:3}); } catch {} }
