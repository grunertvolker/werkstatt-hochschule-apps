/* Dependency-free integration tests: real Fetch/Streams/WebCrypto, simulated DOM/SW lifecycle.
   These are not a substitute for tests in actual browser engines. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const root=path.resolve(__dirname,'..'),base='https://example.test/apps/';
const manifestSource=fs.readFileSync(path.join(root,'peschitta-manifest.js'),'utf8');
const actual=vm.runInNewContext(manifestSource+';PESCHITTA',{URL,self:{location:{href:base+'peschitta-sw.js'}}});
const loaderSource=fs.readFileSync(path.join(root,'peschitta-loader.js'),'utf8');
const swSource=fs.readFileSync(path.join(root,'peschitta-sw.js'),'utf8');
const report={date:'2026-12-31',node:process.version,browserTests:'NOT RUN: local Chromium missing; download blocked; cloud browser cannot reach local server',tests:[]};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){const start=Date.now();while(!fn()){if(Date.now()-start>20000)throw Error('Timed out waiting for test state');await delay(5);}}
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function fixture(){
 const bytes=Buffer.from('<!doctype html><meta charset="utf-8"><title>ܦܫܝܛܬܐ</title><p>'+('ܒܪܫܝܬ · unverändert; '.repeat(700))) ;
 const files=Array.from({length:8},(_,i)=>{const a=Math.floor(i*bytes.length/8),b=Math.floor((i+1)*bytes.length/8),body=bytes.subarray(a,b);return {name:`peschitta-data-0${i}.bin`,size:body.length,sha256:sha(body),body};});
 return {...actual,files,total:bytes.length,version:sha(bytes),dataCache:actual.prefix+'data-test-'+sha(bytes)};
}
class Element {
 constructor(){this.textContent='';this.hidden=false;this.disabled=false;this.value='0';this.children=[];this.attrs={};}
 append(e){this.children.push(e);}setAttribute(k,v){this.attrs[k]=v;}
}
class DiskCaches {
 constructor(){this.dir=fs.mkdtempSync(path.join(os.tmpdir(),'peschitta-test-'));this.stores=new Map();this.serial=0;this.quotaFailure=false;}
 async open(name){if(!this.stores.has(name))this.stores.set(name,new Map());const rows=this.stores.get(name),owner=this;
 return {
  async put(key,response){key=String(key?.url||key);if(owner.quotaFailure&&key.endsWith('.bin'))throw new DOMException('injected quota','QuotaExceededError');const bytes=Buffer.from(await response.arrayBuffer()),file=path.join(owner.dir,String(owner.serial++));fs.writeFileSync(file,bytes);rows.set(key,{file,headers:[...response.headers],status:response.status});},
  async match(key){key=String(key?.url||key);const x=rows.get(key);if(!x)return undefined;return new Response(Readable.toWeb(fs.createReadStream(x.file)),{headers:x.headers,status:x.status});},
  async delete(key){return rows.delete(String(key?.url||key));},
  async keys(){return [...rows.keys()].map(url=>({url}));}
 };}
 async keys(){return [...this.stores.keys()];}async delete(n){return this.stores.delete(n);}close(){fs.rmSync(this.dir,{recursive:true,force:true});}
}
function environment(M=fixture(),options={}){
 const caches=new DiskCaches(),els={};for(const id of ['status','progress','detail','storage','error','start','cancel','open','temporary','parallel','persist','clear','persistence','packages'])els[id]=new Element();
 els.parallel.value='2';for(const id of ['error','start','cancel','open'])els[id].hidden=true;
 const stats={requests:[],active:0,max:0,sent:0,maxArray:0,documentWrites:0},storage=new Map();
 let offline=false,fault=null,navigated=null,documentText=null;
 const activeTimers=new Set();
 const worker={state:'activated',addEventListener(){},removeEventListener(){}};
 const document={currentScript:{src:base+'peschitta-manifest.js'},getElementById:id=>els[id],createElement:()=>new Element(),
 open(){stats.documentWrites++;},write(html){documentText=html;},close(){}};
 const navigator={deviceMemory:options.memory||8,connection:{saveData:false},serviceWorker:{register:async()=>{
  if(options.swFailure)throw Error('worker blocked');
  if(options.pendingWorker){
   const listeners=new Set(),fresh={state:'installing',addEventListener:(k,fn)=>listeners.add(fn),removeEventListener:(k,fn)=>listeners.delete(fn)};
   setTimeout(()=>{fresh.state=options.failedWorker?'redundant':'activated';for(const fn of listeners)fn();},80);
   return {active:worker,installing:fresh};
  }
  return {active:worker};
 }},storage:{estimate:async()=>({quota:options.quota??1e10,usage:0}),persist:async()=>!!options.persist}};
 class TrackedArray extends Uint8Array{constructor(arg,...rest){super(arg,...rest);if(typeof arg==='number')stats.maxArray=Math.max(stats.maxArray,arg);}}
 async function fetcher(input,init={}){
  const u=new URL(String(input?.url||input),base),name=path.basename(u.pathname);stats.requests.push(name);
  if(offline)throw new TypeError('offline');
  const f=M.files.find(x=>x.name===name);
  if(!f)return new Response(fs.readFileSync(path.join(root,name)),{headers:{'Content-Type':name.endsWith('.js')?'text/javascript':'text/html'}});
  init.signal?.throwIfAborted();
  if(fault?.name===name&&fault.kind==='http')return new Response('injected',{status:503});
  let data=f.body||fs.readFileSync(path.join(root,name));
  if(fault?.name===name&&fault.kind==='corrupt'){data=Buffer.from(data);data[128]^=1;}
  if(fault?.name===name&&fault.kind==='short')data=data.subarray(0,data.length-10);
  if(fault?.name===name&&fault.kind==='long')data=Buffer.concat([data,Buffer.from('too long')]);
  const chunkSize=options.real?512*1024:256;let offset=0,ended=false;
  stats.active++;stats.max=Math.max(stats.max,stats.active);
  const finish=()=>{if(!ended){ended=true;stats.active--;}};
  return new Response(new ReadableStream({
    async pull(controller){
      await delay(options.real?1:2);
      if(init.signal?.aborted){finish();controller.error(new DOMException('cancelled','AbortError'));return;}
      if(ended)return;
      if(offset===data.length){finish();controller.close();return;}
      const p=data.subarray(offset,offset+chunkSize);offset+=p.length;stats.sent+=p.length;controller.enqueue(p);
    },cancel(){finish();}
  }));
 }
 const scope={PESCHITTA:M,document,navigator,caches,crypto:crypto.webcrypto,URL,URLSearchParams,Response,ReadableStream,Blob,TextDecoder,Uint8Array:TrackedArray,DOMException,AbortController,MessageChannel,
  location:{search:options.auto?'':'?manage=1',hash:'#ref=John.1.1',href:base+'peschitta.html?manage=1',replace:u=>{navigated=u;}},
  performance,console,isSecureContext:true,setTimeout,clearTimeout,setInterval:(fn,ms)=>{const t=setInterval(fn,ms);activeTimers.add(t);return t;},clearInterval:t=>{clearInterval(t);activeTimers.delete(t);},
  localStorage:{setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)}};
 scope.window=scope;vm.createContext(scope);vm.runInContext(loaderSource,scope);
 const api={M,caches,els,stats,scope,storage,fetcher,get navigated(){return navigated;},get html(){return documentText;},set offline(v){offline=v;},set fault(v){fault=v;},
  async initialized(){await until(()=>!els.start.disabled);},async start(){els.start.onclick();await delay(0);},async done(){await until(()=>!els.start.disabled);},
  reset(){stats.requests=[];stats.max=stats.active;stats.sent=0;},async names(){return (await (await caches.open(M.dataCache)).keys()).map(x=>path.basename(new URL(x.url).pathname));},
  close(){for(const t of activeTimers)clearInterval(t);caches.close();}};
 scope.fetch=fetcher;
 return api;
}
async function workerFor(e){
 const handlers={};const self={location:{href:base+'peschitta-sw.js'},PESCHITTA:e.M,clients:{claim:async()=>{}},skipWaiting:async()=>{},addEventListener:(type,fn)=>{handlers[type]=fn;}};
 const scope={self,caches:e.caches,URL,Response,ReadableStream,fetch:e.fetcher,importScripts:()=>{}};
 vm.createContext(scope);vm.runInContext(swSource,scope);
 async function dispatch(type,event={}){let promise;handlers[type]({...event,waitUntil:p=>{promise=p;},respondWith:p=>{promise=p;}});return promise;}
 return {install:()=>dispatch('install'),activate:()=>dispatch('activate'),request:(url,mode='navigate')=>dispatch('fetch',{request:{url,method:'GET',mode}})};
}
async function test(name,fn){const t=performance.now();await fn();const r={name,status:'PASS',ms:Math.round(performance.now()-t)};report.tests.push(r);console.log(JSON.stringify(r));}
(async()=>{
 await test('Original packages: 8 exact sizes, hashes, total and unchanged Git blobs',async()=>{
  const h=crypto.createHash('sha256');let total=0;
  for(const f of actual.files){const b=fs.readFileSync(path.join(root,f.name));assert.equal(b.length,f.size);assert.equal(sha(b),f.sha256);h.update(b);total+=b.length;}
  assert.equal(total,140950653);assert.equal(h.digest('hex'),actual.version);
  assert.equal(require('node:child_process').execFileSync('git',['diff','--name-only','HEAD','--','peschitta-data-*.bin'],{cwd:root}).toString(),'');
 });
 await test('Full 140950653-byte load: bounded concurrency, byte progress, verified disk cache',async()=>{
  const e=environment(actual,{real:true});try{
   await e.initialized();await e.start();await until(()=>e.els.progress.value>0&&e.els.progress.value<actual.total&&e.els.progress.value%18874368!==0);
   await e.done();assert.equal(e.stats.max,2);assert.equal(e.stats.sent,actual.total);assert.equal((await e.names()).length,8);assert.equal(e.els.progress.value,actual.total);assert.match(e.els.detail.textContent,/8\/8 geprüft/);
   assert.equal(e.stats.maxArray,18874368);assert.equal(e.els.error.hidden,true);assert.equal(e.els.open.hidden,false);
   const sw=await workerFor(e);await sw.install();await sw.activate();e.offline=true;
   const r=await sw.request(base+'peschitta.html?view=study&v='+actual.version);
   const hash=crypto.createHash('sha256'),reader=r.body.getReader();let total=0;
   while(true){const {value,done}=await reader.read();if(done)break;hash.update(value);total+=value.length;}
   assert.equal(total,actual.total);assert.equal(hash.digest('hex'),actual.version);
   report.realData={bytes:total,streamSHA256:actual.version,maxConcurrentDownloads:e.stats.max,maxExplicitArrayBytes:e.stats.maxArray};
   e.reset();await e.start();await e.done();assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,0);
   const shell=await sw.request(base+'peschitta.html?manage=1');assert.match(await shell.text(),/Offline-Speicher/);
   const js=await sw.request(base+'peschitta-loader.js','cors');assert.match(await js.text(),/async function download/);
   assert.equal(await sw.request(base+'other.html'),undefined);
   e.els.open.onclick();assert.match(e.navigated,/#ref=John\.1\.1$/);
  } finally {e.close();}
 });
 await test('Worker installation caches only three small shell files',async()=>{
  const e=environment();try{await e.initialized();const sw=await workerFor(e);e.reset();await sw.install();assert.deepEqual(e.stats.requests.sort(),['peschitta-loader.js','peschitta-manifest.js','peschitta.html']);assert.equal((await e.names()).length,0);}finally{e.close();}
 });
 for(const kind of ['http','short','long','corrupt'])await test('Reject '+kind+' data; retry reuses complete packages',async()=>{
  const e=environment();try{await e.initialized();e.fault={kind,name:'peschitta-data-03.bin'};await e.start();await e.done();assert.equal(e.els.open.hidden,true);assert.equal(e.els.error.hidden,false);const saved=await e.names();assert(saved.length>=2);assert(!saved.includes('peschitta-data-03.bin'));e.fault=null;e.reset();await e.start();await e.done();assert.equal(e.els.error.hidden,true);assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,8-saved.length);assert.equal((await e.names()).length,8);}finally{e.close();}
 });
 await test('Cancellation joins workers before retry; resumes cached packages',async()=>{
  const e=environment();try{await e.initialized();await e.start();await until(()=>/[1-7]\/8 geprüft/.test(e.els.detail.textContent));e.els.cancel.onclick();await e.done();assert.match(e.els.status.textContent,/angehalten/);assert.equal(e.stats.active,0);const saved=await e.names();e.reset();await e.start();await e.done();assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,8-saved.length);}finally{e.close();}
 });
 await test('Low quota detected before any package fetch',async()=>{
  const e=environment(undefined,{quota:1024});try{await e.initialized();await e.start();await e.done();assert.match(e.els.error.textContent,/Offline-Speicher/);assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,0);}finally{e.close();}
 });
 await test('QuotaExceededError on cache.put leaves no verified partial package',async()=>{
  const e=environment();try{await e.initialized();e.caches.quotaFailure=true;await e.start();await e.done();assert.match(e.els.error.textContent,/Offline-Speicher/);assert.equal((await e.names()).length,0);assert.equal(e.stats.active,0);}finally{e.close();}
 });
 await test('Service worker failure offers fallback without starting package fetch',async()=>{
  const e=environment(undefined,{swFailure:true});try{await e.initialized();await e.start();await e.done();assert.match(e.els.error.textContent,/worker blocked/);assert.equal(e.els.temporary.disabled,false);assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,0);}finally{e.close();}
 });
 await test('Fallback preserves UTF-8 bytes/order and does not create offline packages',async()=>{
  const e=environment();try{await e.initialized();e.els.temporary.onclick();await until(()=>e.html!==null);assert.equal(sha(Buffer.from(e.html)),e.M.version);assert.equal((await e.names()).length,0);assert.equal(e.stats.documentWrites,1);}finally{e.close();}
 });
 await test('Reduced-memory hint selects one transfer',async()=>{
  const e=environment(undefined,{memory:2});try{await e.initialized();assert.equal(e.els.parallel.value,'1');await e.start();await e.done();assert.equal(e.stats.max,1);}finally{e.close();}
 });
 await test('Three-transfer option respects chosen concurrency',async()=>{
  const e=environment();try{await e.initialized();e.els.parallel.value='3';await e.start();await e.done();assert.equal(e.stats.max,3);}finally{e.close();}
 });
 await test('Missing offline package redirects; only missing is refetched',async()=>{
  const e=environment();try{await e.initialized();await e.start();await e.done();const c=await e.caches.open(e.M.dataCache);await c.delete(base+e.M.files[4].name);const sw=await workerFor(e);const r=await sw.request(base+'peschitta.html?view=study&v='+e.M.version);assert.equal(r.status,302);assert.match(r.headers.get('Location'),/manage=1&missing=1/);e.reset();await e.start();await e.done();assert.deepEqual(e.stats.requests.filter(x=>x.endsWith('.bin')),['peschitta-data-04.bin']);}finally{e.close();}
 });
 await test('Deleting data preserves notes, shell and foreign caches',async()=>{
  const e=environment();try{await e.initialized();await e.start();await e.done();e.storage.set('gbk-peshitta-west-feedback-v1','keep');await (await e.caches.open('another-app')).put(base+'other',new Response('keep'));await (await e.caches.open(e.M.prefix+'data-old')).put(base+'old',new Response('old'));await (await e.caches.open(e.M.shellCache)).put(base+'peschitta.html',new Response('shell'));await e.els.clear.onclick();assert.equal((await e.names()).length,0);assert.equal(e.storage.get('gbk-peshitta-west-feedback-v1'),'keep');assert.equal(await (await (await e.caches.open('another-app')).match(base+'other')).text(),'keep');assert.equal(await (await (await e.caches.open(e.M.shellCache)).match(base+'peschitta.html')).text(),'shell');assert(!(await e.caches.keys()).includes(e.M.prefix+'data-old'));}finally{e.close();}
 });
 await test('Normal entry auto-opens study and preserves deep-link fragment',async()=>{
  const e=environment(undefined,{auto:true});try{await until(()=>e.navigated!==null);assert.match(e.navigated,/view=study&v=/);assert.match(e.navigated,/#ref=John\.1\.1$/);assert.equal((await e.names()).length,8);}finally{e.close();}
 });
 await test('Existing active worker does not bypass new-worker activation',async()=>{
  const e=environment(undefined,{pendingWorker:true});try{await e.initialized();await e.start();await delay(35);assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,0);await e.done();assert.equal((await e.names()).length,8);}finally{e.close();}
 });
 await test('Failed replacement worker stops before data fetch',async()=>{
  const e=environment(undefined,{pendingWorker:true,failedWorker:true});try{await e.initialized();await e.start();await e.done();assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,0);assert.match(e.els.error.textContent,/Offline-Einrichtung fehlgeschlagen/);}finally{e.close();}
 });
 await test('Previous data revisions and unverified current entries are never reused',async()=>{
  const e=environment();try{await e.initialized();const old=await e.caches.open(e.M.prefix+'data-old'),current=await e.caches.open(e.M.dataCache);for(const f of e.M.files)await old.put(base+f.name,new Response(f.body));await current.put(base+e.M.files[0].name,new Response(e.M.files[0].body));e.reset();await e.start();await e.done();assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,8);assert.equal((await e.names()).length,8);}finally{e.close();}
 });
 await test('Missing WebCrypto is rejected before downloading even in temporary mode',async()=>{
  const e=environment();try{await e.initialized();e.scope.crypto={};e.els.temporary.onclick();await e.done();assert.match(e.els.error.textContent,/HTTPS/);assert.equal(e.stats.requests.filter(x=>x.endsWith('.bin')).length,0);}finally{e.close();}
 });
 await test('Storage persistence denial is reported without a false guarantee',async()=>{
  const e=environment();try{await e.initialized();await e.els.persist.onclick();assert.match(e.els.persistence.textContent,/nicht gewährt/);}finally{e.close();}
 });
})().then(()=>{report.status='PASS';}).catch(e=>{report.status='FAIL';report.error=e.stack;console.error(e);process.exitCode=1;}).finally(()=>{fs.writeFileSync(path.join(root,'tests/runtime-results.json'),JSON.stringify(report,null,2)+'\n');});
