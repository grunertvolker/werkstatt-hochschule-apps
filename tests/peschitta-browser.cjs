/* Run: node tests/peschitta-browser.cjs (Playwright + Chromium required). */
const {chromium, devices} = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const manifest = fs.readFileSync(path.join(root, 'peschitta-manifest.js'), 'utf8');
const {PESCHITTA:M} = require('node:vm').runInNewContext(manifest + ';({PESCHITTA})', {URL, self:{location:{href:'http://localhost/peschitta-sw.js'}}});
const original = require('node:child_process').execFileSync('git', ['show','HEAD:peschitta.html'], {cwd:root});
let stats, fault = null;
function reset() {stats = {requests:[],active:0,max:0,sent:0};}
reset();
const server = http.createServer(async (req,res) => {
  const u = new URL(req.url,'http://localhost'), name = path.basename(u.pathname);
  stats.requests.push(u.pathname);
  if (name === 'original.html') {res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end(original);return;}
  if (name === 'other.html') {res.end('<!doctype html><title>Other application</title>Other application');return;}
  const file = path.join(root,name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {res.writeHead(404);res.end();return;}
  const isData = /^peschitta-data-\d\d.bin$/.test(name);
  if (!isData) {res.writeHead(200, {'Content-Type':name.endsWith('.js')?'text/javascript':'text/html','Cache-Control':'no-store'});fs.createReadStream(file).pipe(res);return;}
  stats.active++; stats.max=Math.max(stats.max,stats.active);
  let done=false;
  res.on('close',()=>{if(!done){done=true;stats.active--;}});
  await new Promise(r=>setTimeout(r,60));
  if (res.destroyed) return;
  if (fault?.name===name && fault.kind==='http') {res.writeHead(503);res.end('injected failure');return;}
  let data=fs.readFileSync(file);
  if(fault?.name===name && fault.kind==='corrupt') {data=Buffer.from(data);data[128]^=1;}
  if(fault?.name===name && fault.kind==='short') data=data.subarray(0,data.length-1000);
  if(fault?.name===name && fault.kind==='long') data=Buffer.concat([data,Buffer.from('extra')]);
  res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'});
  for(let i=0;i<data.length;i+=512*1024){
    if(res.destroyed)break;
    const b=data.subarray(i,i+512*1024);res.write(b);stats.sent+=b.length;
    await new Promise(r=>setTimeout(r,8));
  }
  res.end();
});
const results=[];
async function test(name, fn) {const t=performance.now();await fn();const r={name,status:'PASS',ms:Math.round(performance.now()-t)};results.push(r);console.log(JSON.stringify(r));}
const opts={executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--no-sandbox']};
let browser, base;
async function context(options={}){return browser.newContext(options);}
async function ready(page){await page.waitForFunction(()=>document.querySelector('#open') && !document.querySelector('#open').hidden && !document.querySelector('#open').disabled,{},{timeout:120000});}
async function appReady(page){await page.waitForFunction(()=>document.querySelector('#book')?.options.length>20 && document.querySelector('#chapterReading')?.textContent.length>50,{},{timeout:120000});}
async function manage(page,prefix='apps'){await page.goto(base+'/'+prefix+'/peschitta.html?manage=1');await page.waitForFunction(()=>document.querySelector('#storage')?.textContent.includes('RAM') || document.querySelector('#storage')?.textContent.includes('Keine Speicher'));}
async function cachedNames(page){return page.evaluate(async()=>{const c=await caches.open(PESCHITTA.dataCache);return (await c.keys()).map(x=>x.url.split('/').pop());});}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch(opts);
 const ctx=await context(), page=await ctx.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await test('All 8 source packages retain sizes and SHA-256',async()=>{
   let total=0;const h=crypto.createHash('sha256');
   for(const f of M.files){const b=fs.readFileSync(path.join(root,f.name));assert.equal(b.length,f.size);assert.equal(crypto.createHash('sha256').update(b).digest('hex'),f.sha256);total+=b.length;h.update(b);}
   assert.equal(total,M.total);assert.equal(h.digest('hex'),M.version);
 });
 await test('Cold load: 2 downloads, byte progress, verified cache',async()=>{
   reset();await manage(page);await page.click('#start');
   await page.waitForFunction(()=>document.querySelector('progress').value>0 && document.querySelector('progress').value<18874368);
   await ready(page);assert.equal(stats.max,2);assert.equal(stats.sent,M.total);
   assert.equal((await cachedNames(page)).length,8);
   assert.equal(await page.locator('progress').getAttribute('value'),String(M.total));
   assert.match(await page.locator('#detail').textContent(),/8\/8 geprüft/);
 });
 await test('Streamed document: exact bytes and functional study UI',async()=>{
   reset();const nav=page.waitForNavigation({waitUntil:'domcontentloaded'});await page.click('#open');const response=await nav;await appReady(page);
   const b=await response.body();assert.equal(b.length,M.total);assert.equal(crypto.createHash('sha256').update(b).digest('hex'),M.version);
   assert.equal(stats.requests.filter(p=>p.endsWith('.bin')).length,0);
   assert.equal(await page.locator('script').count(),4519);
   await page.locator('#direct').fill('Joh 1,1');await page.locator('#directForm').evaluate(f=>f.requestSubmit());
   await page.waitForFunction(()=>document.querySelector('#chapterReading').textContent.includes('Wort'));
   await page.click('#sourcesBtn');assert.equal(await page.locator('#sourcesDialog').evaluate(e=>e.open),true);
   assert.equal(errors.length,0,errors.join('\n'));
 });
 await test('Warm loader: no package requests',async()=>{reset();await manage(page);await page.click('#start');await ready(page);assert.equal(stats.requests.filter(p=>p.endsWith('.bin')).length,0);});
 await test('Offline: shell, assets, study, reload and deep link',async()=>{
   await ctx.setOffline(true);await manage(page);await page.click('#start');await ready(page);
   await page.evaluate(()=>location.hash='ref=John.1.1');await page.click('#open');await appReady(page);
   await page.reload({waitUntil:'domcontentloaded'});await appReady(page);
   await ctx.setOffline(false);
 });
 await test('Narrow scope: another app has no controller',async()=>{const p=await ctx.newPage();await p.goto(base+'/apps/other.html');assert.equal(await p.evaluate(()=>navigator.serviceWorker.controller),null);await p.close();});
 await test('Evicted package: recover to loader and fetch only missing file',async()=>{
   await manage(page);await page.evaluate(async()=>{const c=await caches.open(PESCHITTA.dataCache);await c.delete(new URL(PESCHITTA.files[4].name,PESCHITTA.base));});
   await page.goto(base+'/apps/peschitta.html?view=study&v='+M.version);await page.waitForURL(/missing=1/);
   reset();await page.click('#start');await ready(page);assert.equal(stats.requests.filter(p=>p.endsWith('.bin')).length,1);assert(stats.requests.some(p=>p.endsWith('04.bin')));
 });
 await test('Delete offline data preserves annotations and foreign cache',async()=>{
   await manage(page);await page.evaluate(async()=>{localStorage.setItem('gbk-peshitta-west-feedback-v1','keep');await (await caches.open('other-app')).put('/other',new Response('keep'));});
   await page.click('#clear');await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('gelöscht'));
   assert.equal((await cachedNames(page)).length,0);
   assert.equal(await page.evaluate(()=>localStorage.getItem('gbk-peshitta-west-feedback-v1')),'keep');
   assert.equal(await page.evaluate(async()=>(await (await caches.open('other-app')).match('/other')).text()),'keep');
 });
 await ctx.close();
 for(const kind of ['http','short','long','corrupt']) await test('Reject '+kind+' package; resume completed packages',async()=>{
   const c=await context(),p=await c.newPage();fault={name:'peschitta-data-03.bin',kind};reset();
   await manage(p);await p.click('#start');await p.waitForFunction(()=>!document.querySelector('#start').hidden && !document.querySelector('#start').disabled,{},{timeout:30000});
   assert.equal(await p.locator('#open').isVisible(),false);assert.equal(await p.locator('#error').isVisible(),true);
   const saved=await cachedNames(p);assert(saved.length>=2);assert(!saved.includes('peschitta-data-03.bin'));
   fault=null;reset();await p.click('#start');await ready(p);
   assert.equal(stats.requests.filter(p=>p.endsWith('.bin')).length,8-saved.length);await c.close();
 });
 await test('Cancel settles workers; retry reuses completed cache',async()=>{
   const c=await context(),p=await c.newPage();await manage(p);await p.click('#start');
   await p.waitForFunction(()=>/[1-7]\/8 geprüft/.test(document.querySelector('#detail').textContent));
   await p.click('#cancel');await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('angehalten'));
   const saved=await cachedNames(p);assert(saved.length>=2);reset();await p.click('#start');await ready(p);
   assert.equal(stats.requests.filter(x=>x.endsWith('.bin')).length,8-saved.length);await c.close();
 });
 await test('Low quota detected before package download',async()=>{
   const c=await context();await c.addInitScript(()=>{navigator.storage.estimate=async()=>({quota:1024,usage:0});});const p=await c.newPage();reset();await manage(p);await p.click('#start');await p.waitForSelector('#error:visible');
   assert.equal(stats.requests.filter(x=>x.endsWith('.bin')).length,0);assert.match(await p.locator('#error').textContent(),/Offline-Speicher/);await c.close();
 });
 await test('Cache write quota error stops cleanly',async()=>{
   const c=await context();await c.addInitScript(()=>{const put=Cache.prototype.put;Cache.prototype.put=function(req,res){if(String(req).endsWith('.bin'))return Promise.reject(new DOMException('injected','QuotaExceededError'));return put.call(this,req,res);};});const p=await c.newPage();await manage(p);await p.click('#start');await p.waitForSelector('#error:visible');assert.match(await p.locator('#error').textContent(),/Offline-Speicher/);assert.equal((await cachedNames(p)).length,0);await c.close();
 });
 await test('Service worker failure offers explicit fallback',async()=>{
   const c=await context();await c.addInitScript(()=>{navigator.serviceWorker.register=async()=>{throw Error('worker blocked');};});const p=await c.newPage();reset();await p.goto(base+'/apps/peschitta.html');await p.waitForSelector('#error:visible');assert.equal(stats.requests.filter(x=>x.endsWith('.bin')).length,0);assert.equal(await p.locator('#temporary').isEnabled(),true);await c.close();
 });
 await test('No offline cache: fallback document remains functional',async()=>{
   const c=await context(),p=await c.newPage();await manage(p);await p.click('#temporary');await appReady(p);assert.equal((await cachedNames(p)).length,0);assert.equal(await p.locator('script').count(),4519);await c.close();
 });
 await test('Mobile 390px / reduced memory selects one download, functional UI',async()=>{
   const c=await context({...devices['Pixel 5']});await c.addInitScript(()=>Object.defineProperty(navigator,'deviceMemory',{value:2}));const p=await c.newPage();await manage(p);assert.equal(await p.locator('#parallel').inputValue(),'1');assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));reset();await p.click('#start');await ready(p);assert.equal(stats.max,1);await p.click('#open');await appReady(p);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await c.close();
 });
 const report={date:'2026-12-31',browser:await browser.version(),dataBytes:M.total,sourceCommit:'cc81364e21dd749b0e69a27c4edc8a9a75603003',tests:results};
 fs.writeFileSync(path.join(root,'tests/browser-results.json'),JSON.stringify(report,null,2)+'\n');
})().catch(e=>{console.error(e);process.exitCode=1;fs.writeFileSync(path.join(root,'tests/browser-results.partial.json'),JSON.stringify({tests:results,error:e.stack},null,2));}).finally(async()=>{await browser?.close();server.close();});
