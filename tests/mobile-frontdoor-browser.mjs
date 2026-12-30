import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync,statSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve,extname,sep} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'dist');
const label=process.argv[3]||'mobile-frontdoor';
const out=process.argv[4]?resolve(process.argv[4]):mkdtempSync(join(tmpdir(),'qr-ui-evidence-'));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2','.json':'application/json'};
let external=[], businessWrites=0;
const server=createServer((req,res)=>{
 if(req.method!=='GET'&&req.method!=='HEAD'){businessWrites++;res.writeHead(405).end();return}
 try{const u=new URL(req.url,'http://127.0.0.1'); let p=resolve(root,'.'+decodeURIComponent(u.pathname));
 if(p!==root&&!p.startsWith(root+sep)){res.writeHead(403).end();return}
 if(existsSync(p)&&statSync(p).isDirectory())p=join(p,'index.html');
 if(!existsSync(p))p=join(root,'index.html');
 const b=readFileSync(p);res.writeHead(200,{'Content-Type':mime[extname(p)]||'application/octet-stream','Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:b);
 }catch(e){res.writeHead(500).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const chrome=process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'/usr/bin/google-chrome');
const profile=mkdtempSync(join(tmpdir(),'qr-ui-qa-'));
const child=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws;
try{
 const file=join(profile,'DevToolsActivePort');
 for(let i=0;i<100&&!existsSync(file);i++)await sleep(100);
 const port=readFileSync(file,'utf8').split(/\r?\n/)[0];
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let id=0, pending=new Map(), exceptions=[];
 const send=(method,params={})=>new Promise((r,j)=>{const n=++id;pending.set(n,{r,j});ws.send(JSON.stringify({id:n,method,params}));setTimeout(()=>{if(pending.has(n)){pending.delete(n);j(new Error('CDP timeout '+method))}},12000).unref()});
 ws.onmessage=async m=>{const a=JSON.parse(m.data);if(a.id){const p=pending.get(a.id);if(p){pending.delete(a.id);a.error?p.j(new Error(JSON.stringify(a.error))):p.r(a.result)}}
 else if(a.method==='Fetch.requestPaused'){const {requestId,request}=a.params;try{if(request.url.startsWith(origin+'/')&&['GET','HEAD'].includes(request.method))await send('Fetch.continueRequest',{requestId});else{external.push({url:new URL(request.url).hostname,method:request.method});await send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'})}}catch{}}
 else if(a.method==='Runtime.exceptionThrown')exceptions.push(a.params.exceptionDetails.text)};
 await send('Page.enable');await send('Runtime.enable');await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
 const ev=async(expression,awaitPromise=false)=>{const r=await send('Runtime.evaluate',{expression,awaitPromise,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value};
 const waitFor=async(s)=>{for(let t=0;t<80;t++){if(await ev(s))return;await sleep(100)}throw new Error('wait failed '+s)};
 const shot=async(name)=>{let r=await send('Page.captureScreenshot',{format:'png',fromSurface:true});writeFileSync(join(out,label+'-'+name+'.png'),Buffer.from(r.data,'base64'))};
 const records=[]; const checks=[]; const check=(condition,name)=>{assert.ok(condition,name);checks.push(name)};
 const scan=()=>ev(`(()=>{const rect=e=>e?{x:Math.round(e.getBoundingClientRect().x),y:Math.round(e.getBoundingClientRect().y),w:Math.round(e.getBoundingClientRect().width),h:Math.round(e.getBoundingClientRect().height),right:Math.round(e.getBoundingClientRect().right)}:null;const tabs=[...document.querySelectorAll('[role=tab]')].map(e=>({text:e.innerText,rect:rect(e)}));const b=[...document.querySelectorAll('button')].filter(e=>e.getBoundingClientRect().width>0);const dl=b.find(e=>/Tải xuống|Download|Tải PNG/i.test(e.textContent));return {width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,header:rect(document.querySelector('header')),input:rect(document.querySelector('#url-input')),download:rect(dl),tabs,visibleButtons:b.slice(0,18).map(e=>e.innerText.trim()),overflow:[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.right>innerWidth+1&&r.height>0&&getComputedStyle(e).position!=='fixed'}).slice(0,12).map(e=>({tag:e.tagName,cl:String(e.className).slice(0,85),right:Math.round(e.getBoundingClientRect().right)}))}})()`);
 for(const [w,h] of [[390,844],[360,780],[320,710],[768,1024],[1024,900],[1280,900]]){
  await send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:w<600});
  await send('Page.navigate',{url:origin+'/'});
  await waitFor("!!document.querySelector('#url-input')");await sleep(600);
  const snap=await scan();records.push({view:'generator',...snap});await shot('generator-'+w);
  check(snap.scrollWidth<=w, w+' no horizontal document overflow');
  check(snap.tabs.length===10&&snap.tabs.every(t=>t.rect.x>=0&&t.rect.right<=w&&t.rect.h>=44),w+' all 10 QR types visible with touch targets');
  check(!!snap.download&&snap.download.y+snap.download.h<=h,w+' visible download on first screen');
  const bounds=await ev(`(()=>{const canvas=document.querySelector('canvas'),button=document.querySelector('[data-testid=qr-fullscreen],button[title="Full-screen inspect"]');if(!canvas||!button)return null;const a=canvas.getBoundingClientRect(),b=button.getBoundingClientRect();return {canvas:{x:a.x,y:a.y,w:a.width,h:a.height},button:{x:b.x,y:b.y,w:b.width,h:b.height},overlap:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top}})()`);
  check(!!bounds&&bounds.canvas.w>0&&bounds.button.w>0&&!bounds.overlap,w+' fullscreen control does not overlap visible QR canvas');
  if(w===390){
    // Exercise each tab separately across React render tasks.
    for(let n=0;n<10;n++){await ev(`document.querySelectorAll('[role=tab]')[${n}].click()`);await waitFor(`document.querySelectorAll('[role=tab]')[${n}].getAttribute('aria-selected')==='true'`);}
    check(true,'all 10 QR types switch');
    await ev("document.querySelectorAll('[role=tab]')[0].click()");await waitFor("!!document.querySelector('#url-input')");
    await ev(`(()=>{const e=document.querySelector('#url-input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'https://example.invalid/qr-ui-qa');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    await waitFor("document.querySelector('#url-input').value==='https://example.invalid/qr-ui-qa'");
    await sleep(600);
    // Capture the visible browser pixels, not canvas.toDataURL or exported PNG.
    await ev("document.querySelector('canvas').scrollIntoView({block:'center'})");await sleep(200);
    const clip=await ev(`(()=>{const r=document.querySelector('canvas').getBoundingClientRect();const x=Math.floor(r.left+scrollX),y=Math.floor(r.top+scrollY);return {x,y,width:Math.ceil(r.right+scrollX)-x,height:Math.ceil(r.bottom+scrollY)-y,scale:1}})()`);
    const renderedQr=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:true,clip});
    const renderedPng=join(out,label+'-qr-screen.png');writeFileSync(renderedPng,Buffer.from(renderedQr.data,'base64'));
    await ev("document.querySelector('[data-testid=qr-fullscreen],button[title=\"Full-screen inspect\"]').click()");
    await waitFor("!!document.querySelector('img[alt=\"Enlarged QR preview\"]')");
    check(true,'fullscreen control opens QR inspection');
    await ev("document.querySelector('img[alt=\"Enlarged QR preview\"]').click()");
    await waitFor("!document.querySelector('img[alt=\"Enlarged QR preview\"]')");
    check(true,'fullscreen inspection closes');
    await ev("document.querySelector('[data-testid=mobile-nav-scanner]').click()");
    await waitFor("!!document.querySelector('input[type=file]')");
    await send('DOM.enable');const screenDoc=await send('DOM.getDocument');const screenField=await send('DOM.querySelector',{nodeId:screenDoc.root.nodeId,selector:'input[type=file]'});
    await send('DOM.setFileInputFiles',{nodeId:screenField.nodeId,files:[renderedPng]});
    await waitFor("document.body.innerText.includes('https://example.invalid/qr-ui-qa')");
    check(true,'visible QR screenshot decoded correctly by actual ScannerView upload');
    await ev(`[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Đưa vào trình tạo')).click()`);
    await waitFor("document.querySelector('#url-input')?.value==='https://example.invalid/qr-ui-qa'");
    await sleep(600);
    await ev(`(()=>{window.__qrDownloads=[];const old=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download){window.__qrDownloads.push({name:this.download,href:this.href});return}return old.call(this)};document.querySelector('[data-testid=mobile-download-png]').click();return true})()`);
    await waitFor("window.__qrDownloads.length===1");
    const download=await ev("window.__qrDownloads[0]");
    check(download.name.endsWith('.png')&&download.href.startsWith('data:image/png;base64,'),'mobile PNG action produces actual PNG');
    const testPng=join(out,label+'-qr-smoke.png');writeFileSync(testPng,Buffer.from(download.href.split(',')[1],'base64'));
    await ev("document.querySelector('[data-testid=mobile-nav-scanner]').click()");
    await waitFor("!!document.querySelector('input[type=file]')");
    await send('DOM.enable');const doc=await send('DOM.getDocument');const field=await send('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'input[type=file]'});
    await send('DOM.setFileInputFiles',{nodeId:field.nodeId,files:[testPng]});
    await waitFor("document.body.innerText.includes('https://example.invalid/qr-ui-qa')");
    check(true,'downloaded PNG decoded correctly by actual ScannerView upload');
    await ev(`[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Đưa vào trình tạo')).click()`);
    await waitFor("document.querySelector('#url-input')?.value==='https://example.invalid/qr-ui-qa'");
    check(true,'scan result loads into generator');
    await ev("document.querySelector('[data-testid=mobile-nav-history]').click()");await sleep(200);
    check(await ev("document.querySelector('[data-testid=mobile-nav-history]').getAttribute('aria-current')==='page'"),'mobile history nav opens');
    await ev("document.querySelector('[data-testid=mobile-nav-generator]').click()");await waitFor("!!document.querySelector('#url-input')");
    await ev(`[...document.querySelectorAll('summary')].find(e=>e.textContent.includes('Ví dụ nhanh')).click()`);
    await ev(`[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='github.com').click()`);
    await waitFor("document.querySelector('#url-input').value==='https://github.com'");
    check(true,'quick example still usable');
    await ev(`[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Tùy chỉnh')&&e.getBoundingClientRect().width>0).click()`);await sleep(100);
    await waitFor("document.body.innerText.toLowerCase().includes('kiểu điểm qr')");
    check(true,'customization expands to real controls');
    await ev(`[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Tùy chỉnh')&&e.getBoundingClientRect().width>0).click()`);
    await ev("document.querySelector('[data-testid=mobile-menu]').click()");
    await ev(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='English (EN)').click()`);
    await waitFor("document.querySelector('[data-testid=mobile-nav-workflows]').innerText.includes('Workflows')");
    check(await ev("document.documentElement.scrollWidth<=390"),'mobile English navigation does not overflow');
    await ev("document.querySelector('[data-testid=mobile-menu]').click()");
    await ev(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Tiếng Việt (VI)').click()`);
    await waitFor("document.querySelector('[data-testid=mobile-nav-workflows]').innerText.includes('Quy trình')");
    check(true,'language switch returns to Vietnamese');
    await ev(`[...document.querySelectorAll('button')].find(e=>e.title.startsWith('In (')).click()`);
    await waitFor("[...document.querySelectorAll('h2')].some(e=>e.textContent==='QR Tools Pro')");
    check(true,'existing Pro print gate still opens');
    await ev(`[...document.querySelectorAll('h2')].find(e=>e.textContent==='QR Tools Pro').parentElement.parentElement.parentElement.querySelector('button').click()`);
    await waitFor("![...document.querySelectorAll('h2')].some(e=>e.textContent==='QR Tools Pro')");
  }
  const click=await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.getBoundingClientRect().width>0&&(/Workflows|Quy trình/i.test(e.innerText))&&e.getBoundingClientRect().height>0);if(b){b.click();return true}const m=document.querySelector('button[aria-label="Mở menu"]');if(m){m.click();return false}return false})()`);
  if(!click) await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.getBoundingClientRect().width>0&&/Workflows|Quy trình/i.test(e.innerText));if(!b)return false;b.click();return true})()`);
  await waitFor("document.querySelectorAll('[data-testid^=workflow-]').length===7");await sleep(250);
  const hub=await scan();records.push({view:'workflowHub',...hub});await shot('workflows-'+w);
  check(hub.scrollWidth<=w,w+' workflows no horizontal overflow');
  if(w===390){await ev("document.querySelector('[data-testid=workflow-assets]').click()");await waitFor("document.body.innerText.includes('Quản lý tài sản')&&!document.querySelector('[data-testid=workflow-assets]')");check(true,'asset workflow card opens actual workflow');}

 }
 check(businessWrites===0,'zero business writes');check(exceptions.length===0,'zero uncaught JS exceptions');const result={label,origin,records,checks,checksPassed:checks.length,externalBlockedCount:external.length,externalHosts:[...new Set(external.map(x=>x.url))],businessWrites,exceptions};
 writeFileSync(join(out,label+'-report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{if(ws)ws.close();child.kill();server.close();await sleep(300);try{rmSync(profile,{recursive:true,force:true})}catch{}}
