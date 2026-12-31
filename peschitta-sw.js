/* This worker controls only peschitta.html, never other applications. */
'use strict';
importScripts('peschitta-manifest.js');
const M = self.PESCHITTA;
const shell = new URL('peschitta.html', M.base).href;
const shellFiles = ['peschitta.html', 'peschitta-manifest.js', 'peschitta-loader.js'];
const valid = (r, f) => r && r.headers.get('X-Peschitta-SHA256') === f.sha256 && Number(r.headers.get('Content-Length')) === f.size;
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(M.shellCache);
  // Install just the small shell, no hidden 141 MB prefetch.
  await Promise.all(shellFiles.map(async name => {
    const url = new URL(name, M.base).href;
    const response = await fetch(url, {cache: 'no-store'});
    if (!response.ok) throw Error('Startdatei fehlt: ' + name);
    await cache.put(url, response);
  }));
  await self.skipWaiting();
})()));
// Keep old revisions for open tabs. Deletion is an explicit user action.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
async function studyResponse() {
  const cache = await caches.open(M.dataCache);
  for (const file of M.files) {
    const response = await cache.match(new URL(file.name, M.base).href);
    const ok = valid(response, file);
    if (response?.body) await response.body.cancel();
    if (!ok) return Response.redirect(shell + '?manage=1&missing=1', 302);
  }
  let index = 0, reader;
  const body = new ReadableStream({
    async pull(controller) {
      try {
        while (true) {
          if (!reader) {
            if (index === M.files.length) { controller.close(); return; }
            const file = M.files[index++];
            const response = await cache.match(new URL(file.name, M.base).href);
            if (!valid(response, file) || !response.body) throw Error('Offline-Paket fehlt');
            reader = response.body.getReader();
          }
          const part = await reader.read();
          if (!part.done) { controller.enqueue(part.value); return; }
          reader.releaseLock(); reader = null;
        }
      } catch (error) { controller.error(error); }
    },
    cancel(reason) { return reader?.cancel(reason); }
  });
  // Stream exact bytes in order, even when UTF-8 characters cross package boundaries.
  return new Response(body, {headers: {'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(M.total), 'Cache-Control': 'no-store'}});
}
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== new URL(M.base).origin) return;
  if (url.pathname === new URL(shell).pathname && event.request.mode === 'navigate') {
    if (url.searchParams.get('view') === 'study' && url.searchParams.get('v') === M.version) event.respondWith(studyResponse());
    else event.respondWith((async () => {
      try { const r = await fetch(event.request); if (r.ok) return r; } catch { /* Offline shell below. */ }
      return (await caches.open(M.shellCache)).match(shell);
    })());
  } else if (shellFiles.slice(1).some(name => url.href === new URL(name, M.base).href)) {
    event.respondWith((async () => {
      try { const r = await fetch(event.request); if (r.ok) return r; } catch { /* Offline asset below. */ }
      return (await caches.open(M.shellCache)).match(url.href);
    })());
  }
});
