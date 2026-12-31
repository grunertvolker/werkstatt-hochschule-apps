'use strict';
(() => {
  const M = window.PESCHITTA, $ = id => document.getElementById(id);
  if (!M) { $('status').textContent = 'Die Startdateien fehlen. Bitte die Seite neu laden.'; return; }
  $('progress').max = M.total;
  const params = new URLSearchParams(location.search);
  const state = M.files.map(() => ({loaded: 0, verified: false, label: 'ausstehend'}));
  const number = n => n.toLocaleString('de-DE', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const mb = n => number(n / 1e6) + ' MB', url = f => new URL(f.name, M.base).href;
  let running = false, aborter, timer, networkBytes = 0, started = 0, cache, prepared = false;
  const rows = state.map(() => { const li = document.createElement('li'); $('packages').append(li); return li; });
  if (navigator.connection?.saveData || navigator.deviceMemory <= 2) $('parallel').value = '1';
  function draw() {
    const bytes = state.reduce((sum, p) => sum + p.loaded, 0), verified = state.filter(p => p.verified).length;
    $('progress').value = bytes;
    const percent = number(bytes / M.total * 100);
    $('progress').setAttribute('aria-valuetext', percent + ' Prozent übertragen, ' + verified + ' von 8 Paketen geprüft');
    let detail = mb(bytes) + ' / ' + mb(M.total) + ' · ' + percent + ' % · ' + verified + '/8 geprüft';
    const seconds = (performance.now() - started) / 1000;
    if (running && networkBytes > 0 && seconds >= 1) detail += ' · Netzwerk Ø ' + mb(networkBytes / seconds) + '/s';
    $('detail').textContent = detail;
    state.forEach((p, i) => { rows[i].textContent = M.files[i].name + ': ' + p.label + ' (' + mb(p.loaded) + ')'; });
  }
  function showError(e) {
    $('error').hidden = false;
    $('error').textContent = e.name === 'QuotaExceededError'
      ? 'Der Browser hat nicht genug Offline-Speicher freigegeben. Du kannst Platz schaffen oder ohne Offline-Speicherung öffnen.' : e.message;
  }
  function busy(value) {
    running = value;
    for (const id of ['start', 'temporary', 'clear', 'parallel', 'open']) $(id).disabled = value;
    $('cancel').hidden = !value;
    if (!value) { clearInterval(timer); draw(); }
  }
  async function storageInfo() {
    try {
      const e = await navigator.storage?.estimate?.();
      if (Number.isFinite(e?.quota) && Number.isFinite(e?.usage)) {
        $('storage').textContent = 'Browser-Speicher dieser Website: ' + mb(e.usage) + ' belegt, ungefähr ' + mb(Math.max(0, e.quota - e.usage)) + ' verfügbar. Keine RAM-Messung.';
        return e;
      }
    } catch { /* Estimates are optional and approximate. */ }
    $('storage').textContent = 'Keine Speicherschätzung verfügbar. Offline-Daten benötigen rund 141 MB zuzüglich Verwaltungsdaten.';
  }
  async function scan() {
    for (let i = 0; i < M.files.length; i++) {
      const f = M.files[i], r = await cache.match(url(f));
      const ok = r && r.headers.get('X-Peschitta-SHA256') === f.sha256 && Number(r.headers.get('Content-Length')) === f.size;
      if (r?.body) await r.body.cancel();
      state[i] = {loaded: ok ? f.size : 0, verified: !!ok, label: ok ? 'lokal gespeichert und geprüft' : 'ausstehend'};
      if (r && !ok) await cache.delete(url(f));
    }
    draw();
  }
  async function prepare() {
    if (prepared) return;
    if (!window.isSecureContext || !navigator.serviceWorker || !window.caches || !crypto.subtle) throw Error('Offline-Speicherung ist hier nicht verfügbar. Bitte über HTTPS öffnen oder „Ohne Offline-Speicherung öffnen“ wählen.');
    const reg = await navigator.serviceWorker.register(new URL('peschitta-sw.js', M.base), {scope: new URL('peschitta.html', M.base).href, updateViaCache: 'none'});
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => finish(Error('Offline-Einrichtung dauert zu lange. Bitte erneut versuchen.')), 20000);
      const worker = reg.installing || reg.waiting || reg.active;
      function finish(error) { clearTimeout(deadline); worker?.removeEventListener('statechange', changed); error ? reject(error) : resolve(); }
      function changed() {
        if (worker?.state === 'activated') finish();
        else if (worker?.state === 'redundant') finish(Error('Offline-Einrichtung fehlgeschlagen.'));
      }
      worker?.addEventListener('statechange', changed); changed();
    });
    cache = await caches.open(M.dataCache); prepared = true;
  }
  async function download(i, signal) {
    const f = M.files[i], p = state[i];
    // One package per worker, never a full-document concatenation buffer.
    const bytes = new Uint8Array(f.size), r = await fetch(url(f), {signal, cache: 'no-store'});
    if (!r.ok) throw Error(f.name + ': HTTP ' + r.status);
    let offset = 0;
    const reader = r.body?.getReader();
    function accept(part) {
      if (offset + part.length > bytes.length) throw Error(f.name + ': Paket ist zu groß.');
      bytes.set(part, offset); offset += part.length;
      p.loaded = offset; networkBytes += part.length; p.label = 'wird geladen';
    }
    try {
      if (reader) { while (true) { const {value, done} = await reader.read(); if (done) break; accept(value); } }
      else accept(new Uint8Array(await r.arrayBuffer()));
    } finally { if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); } }
    if (offset !== f.size) throw Error(f.name + ': unvollständig (' + offset + ' von ' + f.size + ' Bytes).');
    p.label = 'Prüfsumme wird geprüft'; draw();
    if (!crypto.subtle) throw Error('Die Datenprüfung benötigt einen aktuellen Browser und HTTPS.');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
    if (hash !== f.sha256) throw Error(f.name + ': Prüfsumme stimmt nicht. Bitte erneut laden.');
    signal.throwIfAborted();
    return bytes;
  }
  async function load(temporary = false) {
    if (running) return;
    $('error').hidden = true; $('open').hidden = true; $('start').hidden = true;
    busy(true); aborter = new AbortController();
    let failure, replaced = false;
    const parts = [];
    try {
      if (!window.crypto?.subtle) throw Error('Die Datenprüfung benötigt einen aktuellen Browser und HTTPS. Es wurden noch keine Datenpakete geladen.');
      if (!temporary) { await prepare(); await scan(); }
      else state.forEach((p, i) => { state[i] = {loaded: 0, verified: false, label: 'ausstehend'}; });
      aborter.signal.throwIfAborted();
      if (!temporary) {
        const e = await storageInfo(), missing = state.reduce((sum, p, i) => sum + (p.verified ? 0 : M.files[i].size), 0);
        if (missing && e && e.quota - e.usage < missing + 2 * 1024 * 1024) throw new DOMException('Zu wenig Offline-Speicher', 'QuotaExceededError');
      }
      $('status').textContent = temporary ? 'Laden ohne Offline-Speicherung. Diese Variante benötigt mehr Arbeitsspeicher.' : 'Studienbibel wird geladen. Vollständige Pakete werden geprüft und gespeichert.';
      networkBytes = 0; started = performance.now(); timer = setInterval(draw, 200);
      let next = 0;
      const worker = async () => {
        try {
          while (next < M.files.length) {
            aborter.signal.throwIfAborted();
            const i = next++;
            if (!temporary && state[i].verified) continue;
            const bytes = await download(i, aborter.signal);
            if (temporary) parts[i] = new Blob([bytes]);
            else {
              state[i].label = 'wird gespeichert';
              await cache.put(url(M.files[i]), new Response(bytes, {headers: {'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length), 'X-Peschitta-SHA256': M.files[i].sha256}}));
            }
            Object.assign(state[i], {verified: true, label: temporary ? 'geprüft' : 'lokal gespeichert und geprüft'});
          }
        } catch (e) {
          if (!aborter.signal.aborted) { failure = e; aborter.abort(); }
          throw e;
        }
      };
      // Settle all workers before retry/clear. No old writes may outlive this attempt.
      const results = await Promise.allSettled(Array.from({length: Number($('parallel').value)}, worker));
      const rejected = results.find(r => r.status === 'rejected');
      if (rejected) throw failure || rejected.reason;
      aborter.signal.throwIfAborted(); draw();
      $('status').textContent = 'Alle acht Pakete sind vollständig geprüft. Die Studienbibel wird aufgebaut; das kann auf Smartphones etwas dauern.';
      if (temporary) {
        // Compatibility path: full HTML string, but no full-document Uint8Array.
        const html = await new Blob(parts, {type: 'text/html;charset=utf-8'}).text();
        aborter.signal.throwIfAborted(); busy(false);
        replaced = true;
        document.open(); document.write(html); document.close(); return;
      }
      $('open').hidden = false; await storageInfo(); aborter.signal.throwIfAborted();
      if (!params.has('manage')) openStudy();
    } catch (e) {
      if (!temporary && cache) await scan().catch(() => {});
      $('status').textContent = e.name === 'AbortError' ? 'Laden angehalten. Gespeicherte Pakete bleiben erhalten.' : 'Die Studienbibel konnte noch nicht geöffnet werden.';
      if (e.name !== 'AbortError') showError(e);
      $('start').hidden = false;
    } finally { if (!replaced) busy(false); }
  }
  function openStudy() {
    const target = new URL('peschitta.html', M.base);
    target.searchParams.set('view', 'study'); target.searchParams.set('v', M.version); target.hash = location.hash;
    location.replace(target.href);
  }
  $('start').onclick = () => load();
  $('temporary').onclick = () => load(true);
  $('cancel').onclick = () => aborter?.abort();
  $('open').onclick = openStudy;
  $('persist').onclick = async () => {
    try { $('persistence').textContent = await navigator.storage?.persist?.() ? 'Der Browser schützt die Website-Daten vor automatischer Speicherbereinigung.' : 'Der Browser hat den dauerhaften Speicherschutz nicht gewährt. Die Daten bleiben vorerst verfügbar.'; }
    catch { $('persistence').textContent = 'Der Browser bietet hier keinen dauerhaften Speicherschutz an.'; }
  };
  $('clear').onclick = async () => {
    if (running) return;
    busy(true);
    try {
      const names = await caches.keys();
      // Only our data caches. Never delete localStorage, notebooks, or other apps.
      await Promise.all(names.filter(n => n.startsWith(M.prefix + 'data-')).map(n => caches.delete(n)));
      cache = await caches.open(M.dataCache); await scan();
      $('open').hidden = true; $('start').hidden = false;
      $('status').textContent = 'Peschitta-Datenpakete gelöscht. Eigene Notizen und Einstellungen bleiben erhalten.';
      await storageInfo();
    } catch (e) { showError(e); } finally { busy(false); }
  };
  draw();
  if (params.has('manage')) {
    busy(true); $('cancel').hidden = true;
    $('status').textContent = params.has('missing') ? 'Offline-Pakete fehlen. Bitte die fehlenden Pakete nachladen.' : 'Offline-Speicher verwalten oder Studienbibel laden.';
    $('start').hidden = false;
    (async () => {
      try { cache = await caches.open(M.dataCache); await scan(); $('open').hidden = !state.every(p => p.verified); } catch { /* Storage is optional here. */ }
      await storageInfo(); busy(false);
    })();
  } else load();
})();
