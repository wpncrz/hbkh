/* Trading Journal – "backend" działający w całości w przeglądarce.
 * Dane: IndexedDB (trejdy, notatki, zdjęcia). Bybit: REST (przez proxy) + WebSocket (bezpośrednio). */
'use strict';
const Backend = (() => {
  const DAY = 864e5;
  const DEFAULT_SETTINGS = {
    proxyUrl: '', autoSyncMinutes: 5, liveTracking: true, mergePartials: true, historyDays: 730,
    startBalance: 0, currency: 'USDT', notifications: true, tradingEnabled: false,
    setups: ['Breakout', 'Retest', 'Range', 'Trend continuation', 'Reversal', 'Liquidity sweep', 'News'],
    mistakes: ['FOMO', 'Za duża pozycja', 'Brak SL', 'Przesunięty SL', 'Za wczesne wyjście', 'Revenge trade', 'Overtrading', 'Wejście bez planu'],
    emotions: ['Spokój', 'Pewność', 'Strach', 'Chciwość', 'Frustracja', 'Nuda', 'Euforia'],
  };
  const NETWORKS = {
    mainnet: { host: 'api.bybit.com', wsPrivate: 'wss://stream.bybit.com/v5/private', wsPublic: 'wss://stream.bybit.com/v5/public' },
    bytick: { host: 'api.bytick.com', wsPrivate: 'wss://stream.bytick.com/v5/private', wsPublic: 'wss://stream.bytick.com/v5/public' },
    testnet: { host: 'api-testnet.bybit.com', wsPrivate: 'wss://stream-testnet.bybit.com/v5/private', wsPublic: 'wss://stream-testnet.bybit.com/v5/public' },
    demo: { host: 'api-demo.bybit.com', wsPrivate: 'wss://stream-demo.bybit.com/v5/private', wsPublic: 'wss://stream.bybit.com/v5/public' },
  };
  const num = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const uid = (p = '') => p + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
  const clone = (o) => (o === undefined ? o : JSON.parse(JSON.stringify(o)));
  const draftKey = (acc, c, s, side) => `${acc && acc !== 'main' ? acc + '|' : ''}${c}:${s}:${side}`;
  const accOf = (x) => x?.accountId || 'main';

  // ---------------- event bus ----------------
  const listeners = new Set();
  const emit = (type, data) => { for (const fn of listeners) try { fn({ type, data: clone(data) }); } catch (e) { console.error(e); } };

  // ---------------- IndexedDB ----------------
  let dbp;
  const idb = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('trading-journal', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('images'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  async function op(store, mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error('IndexedDB abort'));
    });
  }
  const kvGet = (k) => op('kv', 'readonly', (s) => s.get(k));
  const kvSet = (k, v) => op('kv', 'readwrite', (s) => s.put(v, k));
  const imgGet = (id) => op('images', 'readonly', (s) => s.get(id));
  const imgPut = (id, b) => op('images', 'readwrite', (s) => s.put(b, id));
  const imgDel = (id) => op('images', 'readwrite', (s) => s.delete(id));
  const imgKeys = () => op('images', 'readonly', (s) => s.getAllKeys());

  let state = { trades: [], drafts: {}, meta: {}, settings: { ...DEFAULT_SETTINGS }, accounts: [] };
  const accounts = () => state.accounts || [];
  const getAcc = (id) => accounts().find((a) => a.id === (id || 'main')) || accounts()[0];
  const keyed = (acc) => acc && acc.apiKey && acc.apiSecret;
  let executions = {};
  let saveT, execT;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => kvSet('state', state).catch((e) => console.error('save', e)), 250); };
  const saveExecutions = () => { clearTimeout(execT); execT = setTimeout(() => kvSet('executions', executions).catch(() => {}), 500); };
  window.addEventListener('pagehide', () => { kvSet('state', state); });

  // ---------------- zdjęcia ----------------
  const urls = new Map();
  async function hydrateShot(s) {
    if (s.remote) { s.url = s.remote; return; }
    if (urls.has(s.id)) { s.url = urls.get(s.id); return; }
    const blob = await imgGet(s.id).catch(() => null);
    if (blob) { const u = URL.createObjectURL(blob); urls.set(s.id, u); s.url = u; } else s.url = '';
  }
  const allShotLists = () => [...state.trades.map((t) => t.screenshots || []), ...Object.values(state.drafts).map((d) => d.screenshots || [])];
  async function hydrateAll() { for (const list of allShotLists()) for (const s of list) await hydrateShot(s); }
  function shotInUse(id) { return allShotLists().some((l) => l.some((s) => s.id === id)); }
  async function removeShotData(s) { if (s.remote || shotInUse(s.id)) return; await imgDel(s.id).catch(() => {}); if (urls.has(s.id)) { URL.revokeObjectURL(urls.get(s.id)); urls.delete(s.id); } }

  // ---------------- Bybit REST ----------------
  let transport = null; // { base, proxy, name }
  const ep = (acc) => {
    if (!acc) return NETWORKS.mainnet;
    const n = NETWORKS[acc.network] || NETWORKS.mainnet;
    if (acc.network === 'custom' && acc.customRestUrl) return { ...NETWORKS.mainnet, host: acc.customRestUrl.replace(/^https?:\/\//, '').replace(/\/.*$/, '') };
    return n;
  };
  // dane publiczne (świece, czas): sieć produkcyjna (demo korzysta z tych samych cen)
  const publicAcc = () => { const a = getAcc('main'); return a && ['bytick', 'testnet'].includes(a.network) ? a : null; };
  async function hmac(secret, msg) {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
    return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function detectTransport(force = false) {
    if (mockGet) return { name: 'mock' };
    if (transport && !force) return transport;
    const host = ep(publicAcc()).host;
    const cands = [];
    if (state.settings.proxyUrl) cands.push({ base: state.settings.proxyUrl.trim().replace(/\/+$/, '').replace(/\/bybit-proxy$/, '') + '/bybit-proxy', proxy: true, name: 'Twój proxy' });
    if (/^https?:/.test(location.protocol)) cands.push({ base: new URL('bybit-proxy', location.href).href, proxy: true, name: 'proxy tej strony' });
    cands.push({ base: 'https://' + host, proxy: false, name: 'bezpośrednio' });
    const errors = [];
    for (const c of cands) {
      try {
        const r = await fetch(c.base + '/v5/market/time', { headers: c.proxy ? { 'X-Target-Host': host } : { 'X-BAPI-RECV-WINDOW': '10000' }, signal: AbortSignal.timeout(8000) });
        const j = await r.json();
        if (j.retCode === 0) { transport = c; emit('transport', { name: c.name, base: c.base }); return c; }
        errors.push(`${c.name}: ${j.retMsg || r.status}`);
      } catch (e) { errors.push(`${c.name}: ${e.message}`); }
    }
    const err = new Error('Przeglądarka nie może połączyć się z Bybit REST (blokada CORS). Skonfiguruj proxy – instrukcja w Ustawieniach.');
    err.code = 'NO_TRANSPORT'; err.details = errors;
    throw err;
  }
  let timeOffset = 0;
  let mockGet = null; // tylko do testów
  async function bybitGet(acc, path, params = {}, auth = true, attempt = 0) {
    if (mockGet) return mockGet(path, params, acc);
    if (!acc) acc = publicAcc();
    const s = acc || {};
    const t = await detectTransport();
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    const qs = new URLSearchParams(clean).toString();
    const headers = {};
    if (t.proxy) headers['X-Target-Host'] = ep(acc).host;
    if (auth) {
      if (!s.apiKey || !s.apiSecret) throw new Error('Brak kluczy API Bybit – uzupełnij je w Ustawieniach.');
      const ts = String(Date.now() + timeOffset);
      headers['X-BAPI-API-KEY'] = s.apiKey;
      headers['X-BAPI-TIMESTAMP'] = ts;
      headers['X-BAPI-RECV-WINDOW'] = '10000';
      headers['X-BAPI-SIGN'] = await hmac(s.apiSecret, ts + s.apiKey + '10000' + qs);
    }
    let res;
    try {
      res = await fetch(`${t.proxy ? t.base : 'https://' + ep(acc).host}${path}${qs ? '?' + qs : ''}`, { headers, signal: AbortSignal.timeout(20000) });
    } catch (e) {
      if (attempt < 2) { await sleep(1000 * (attempt + 1)); transport = null; return bybitGet(acc, path, params, auth, attempt + 1); }
      throw new Error('Brak połączenia z Bybit: ' + e.message);
    }
    if (res.status === 403) throw new Error('Bybit zwrócił 403 – dostęp zablokowany (region/IP). Spróbuj sieci "bytick".');
    if (res.status === 429 && attempt < 5) { await sleep(1500 * (attempt + 1)); return bybitGet(acc, path, params, auth, attempt + 1); }
    const text = await res.text();
    let j;
    try { j = JSON.parse(text); } catch { throw new Error(`Nieprawidłowa odpowiedź Bybit (HTTP ${res.status})`); }
    if (j.retCode === 10002 && attempt < 2) { await syncTime(); return bybitGet(acc, path, params, auth, attempt + 1); }
    if ((j.retCode === 10006 || j.retCode === 10018) && attempt < 5) { await sleep(2000 * (attempt + 1)); return bybitGet(acc, path, params, auth, attempt + 1); }
    if (j.retCode !== 0) {
      const hints = { 10003: 'Nieprawidłowy klucz API', 10004: 'Błędny podpis – sprawdź API Secret', 10005: 'Klucz nie ma uprawnień (potrzebne: Read-Only, Contract/Unified)', 10010: 'IP nie jest na białej liście klucza – utwórz klucz bez ograniczenia IP' };
      throw new Error(`Bybit ${j.retCode}: ${hints[j.retCode] || j.retMsg}`);
    }
    return j.result;
  }
  let mockPost = null; // tylko do testów
  async function bybitPost(acc, path, body) {
    const s = acc;
    if (!keyed(acc)) throw new Error('To konto nie ma kluczy API.');
    if (!state.settings.tradingEnabled) throw new Error('Zarządzanie pozycją z wykresu jest wyłączone – włącz je w Ustawieniach.');
    if (mockPost) return mockPost(path, body, acc);
    const t = await detectTransport();
    if (!t.proxy) throw new Error('Do zmian na Bybit potrzebne jest proxy.');
    const json = JSON.stringify(body);
    const ts = String(Date.now() + timeOffset);
    const headers = {
      'Content-Type': 'application/json', 'X-Target-Host': ep(acc).host, 'X-BAPI-API-KEY': s.apiKey, 'X-BAPI-TIMESTAMP': ts,
      'X-BAPI-RECV-WINDOW': '10000', 'X-BAPI-SIGN': await hmac(s.apiSecret, ts + s.apiKey + '10000' + json),
    };
    const res = await fetch(t.base + path, { method: 'POST', headers, body: json, signal: AbortSignal.timeout(15000) });
    let j; try { j = await res.json(); } catch { throw new Error('Proxy nie obsługuje zmian (HTTP ' + res.status + ') – zaktualizuj proxy.'); }
    if (j.error) throw new Error(j.error + ' – zaktualizuj kod proxy.');
    if (j.retCode !== 0) {
      const hints = { 10005: 'klucz nie ma uprawnień do zapisu (potrzebny klucz „Odczyt i zapis”)', 10001: j.retMsg, 34040: 'nic się nie zmieniło', 110017: 'pozycja/ilość nie pasuje (reduce-only)' };
      throw new Error(`Bybit ${j.retCode}: ${hints[j.retCode] || j.retMsg}`);
    }
    setTimeout(() => runtimes.get(acc.id)?.restRefresh(), 700);
    return j.result;
  }
  async function syncTime() {
    try {
      const r = await bybitGet(null, '/v5/market/time', {}, false);
      timeOffset = Math.round(Number(r.timeNano) / 1e6) - Date.now();
      if (!isFinite(timeOffset)) timeOffset = 0;
    } catch {}
  }
  async function paged(acc, path, params) {
    const out = [];
    let cursor, guard = 0;
    do {
      const r = await bybitGet(acc, path, { ...params, cursor });
      out.push(...(r.list || []));
      cursor = r.nextPageCursor;
      guard++;
      await sleep(25);
    } while (cursor && guard < 200);
    return out;
  }
  async function windowed(acc, path, params, startMs, endMs, onProgress) {
    const WEEK = 7 * DAY - 1000;
    const out = [];
    const total = Math.max(1, Math.ceil((endMs - startMs) / WEEK));
    let i = 0;
    for (let end = endMs; end > startMs; end -= WEEK) {
      const start = Math.max(startMs, end - WEEK);
      out.push(...await paged(acc, path, { ...params, startTime: start, endTime: end, limit: 100 }));
      onProgress && onProgress(++i / total);
    }
    return out;
  }
  async function positionsRest(acc, category) {
    if (category === 'linear') {
      const [a, b] = await Promise.all([
        paged(acc, '/v5/position/list', { category, settleCoin: 'USDT', limit: 200 }),
        paged(acc, '/v5/position/list', { category, settleCoin: 'USDC', limit: 200 }).catch(() => []),
      ]);
      return [...a, ...b];
    }
    return paged(acc, '/v5/position/list', { category, limit: 200 });
  }
  async function walletRest(acc) {
    try { return (await bybitGet(acc, '/v5/account/wallet-balance', { accountType: 'UNIFIED' })).list?.[0]; } catch { return (await bybitGet(acc, '/v5/account/wallet-balance', { accountType: 'CONTRACT' })).list?.[0]; }
  }

  // ---------------- SYNC (import historii) ----------------
  const sync = { running: false, progress: 0, step: '', lastRun: null, lastError: null, imported: 0 };
  const setSync = (p) => { Object.assign(sync, p); emit('sync', sync); };
  const posSide = (closingSide) => (closingSide === 'Sell' ? 'Long' : 'Short');

  function storeExecutions(acc, category, list) {
    let added = 0;
    for (const e of list) {
      if (executions[e.execId]) continue;
      executions[e.execId] = { a: acc.id, c: category, s: e.symbol, side: e.side, q: num(e.execQty), p: num(e.execPrice), f: num(e.execFee), t: num(e.execTime), type: e.execType, o: e.orderId };
      added++;
    }
    if (added) saveExecutions();
  }
  function buildExecIndex() {
    const idx = {};
    for (const e of Object.values(executions)) { const k = `${e.a || 'main'}:${e.c}:${e.s}`; (idx[k] = idx[k] || []).push({ ...e }); }
    for (const arr of Object.values(idx)) {
      arr.sort((a, b) => a.t - b.t);
      let net = 0;
      for (const e of arr) {
        e._b = net;
        if (e.type !== 'Funding') net = +(net + (e.side === 'Buy' ? e.q : -e.q)).toFixed(10);
        e._a = net;
      }
    }
    return idx;
  }
  function findOpenInfo(idx, accId, category, symbol, side, closeTime) {
    const arr = idx[`${accId || 'main'}:${category}:${symbol}`];
    if (!arr || !arr.length) return null;
    const eps = 1e-9;
    let oi = -1;
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (e.t > closeTime + 3000) break;
      if (e.type === 'Funding') continue;
      if (Math.abs(e._b) < eps && Math.abs(e._a) > eps) oi = (e._a > 0 ? 'Long' : 'Short') === side ? i : -1;
      if (e._b * e._a < 0) oi = (e._a > 0 ? 'Long' : 'Short') === side ? i : -1;
    }
    if (oi < 0) return null;
    let fees = 0, funding = 0;
    for (let i = oi; i < arr.length && arr[i].t <= closeTime + 3000; i++) arr[i].type === 'Funding' ? (funding += arr[i].f) : (fees += arr[i].f);
    return { openedAt: arr[oi].t, fees, funding };
  }
  const recordToFill = (r) => ({
    orderId: r.orderId, qty: num(r.closedSize) || num(r.qty), entryPrice: num(r.avgEntryPrice), exitPrice: num(r.avgExitPrice),
    entryValue: num(r.cumEntryValue), exitValue: num(r.cumExitValue), pnl: num(r.closedPnl), openFee: num(r.openFee), closeFee: num(r.closeFee),
    leverage: num(r.leverage), orderType: r.orderType, execType: r.execType, time: num(r.updatedTime) || num(r.createdTime),
  });
  function aggregate(t) {
    t.fills.sort((a, b) => a.time - b.time);
    const q = t.fills.reduce((s, f) => s + f.qty, 0);
    t.qty = +q.toFixed(10);
    t.pnl = +t.fills.reduce((s, f) => s + f.pnl, 0).toFixed(8);
    t.entryPrice = q ? t.fills.reduce((s, f) => s + f.entryPrice * f.qty, 0) / q : 0;
    t.exitPrice = q ? t.fills.reduce((s, f) => s + f.exitPrice * f.qty, 0) / q : 0;
    t.entryValue = t.fills.reduce((s, f) => s + (f.entryValue || f.entryPrice * f.qty), 0);
    t.closedAt = t.fills[t.fills.length - 1].time;
    t.leverage = t.fills[t.fills.length - 1].leverage || t.leverage;
    const ff = t.fills.reduce((s, f) => s + f.openFee + f.closeFee, 0);
    if (ff) t.fees = +ff.toFixed(8);
    if (t.fills.some((f) => f.execType === 'BustTrade')) t.liquidated = true;
  }
  const emptyJournal = () => ({ notes: '', setup: '', tags: [], mistakes: [], emotions: [], rating: 0, stopLoss: null, takeProfit: null, risk: null, screenshots: [], timeframe: '', followedPlan: null, invalidation: null, drawings: [] });
  function applyDraft(t, d) {
    for (const f of ['notes', 'setup', 'rating', 'stopLoss', 'takeProfit', 'risk', 'timeframe', 'followedPlan', 'lesson', 'exitReason', 'invalidation']) {
      if (d[f] !== undefined && d[f] !== null && d[f] !== '' && d[f] !== 0) t[f] = d[f];
    }
    for (const f of ['tags', 'mistakes', 'emotions']) if (d[f]?.length) t[f] = [...new Set([...(t[f] || []), ...d[f]])];
    const dids = new Set((t.drawings || []).map((x) => x.id));
    t.drawings = [...(t.drawings || []), ...(d.drawings || []).filter((x) => !dids.has(x.id))];
    const ids = new Set((t.screenshots || []).map((s) => s.id));
    t.screenshots = [...(t.screenshots || []), ...(d.screenshots || []).filter((s) => !ids.has(s.id))];
    if (!t.stopLoss && (d.initialStopLoss || d.autoStopLoss)) t.stopLoss = d.initialStopLoss || d.autoStopLoss;
    if (!t.takeProfit && d.autoTakeProfit) t.takeProfit = d.autoTakeProfit;
    if (d.maxUpnl !== undefined) t.livePeak = d.maxUpnl;
    if (d.minUpnl !== undefined) t.liveTrough = d.minUpnl;
    if (!t.openedAt && d.openedAt) t.openedAt = d.openedAt;
  }
  function importClosedPnl(acc, category, records, idx, openKeys) {
    const known = new Set();
    for (const t of state.trades) for (const f of t.fills || []) known.add(f.orderId + ':' + f.time);
    for (const k of state.meta.deleted || []) known.add(k);
    const byOrder = new Map(records.map((r) => [r.orderId, r]));
    const fresh = records.map(recordToFill).filter((f) => !known.has(f.orderId + ':' + f.time)).sort((a, b) => a.time - b.time);
    let created = 0;
    const touched = new Set();
    for (const fill of fresh) {
      const r = byOrder.get(fill.orderId);
      const side = posSide(r.side);
      const info = findOpenInfo(idx, acc.id, category, r.symbol, side, fill.time);
      let target = null;
      if (state.settings.mergePartials) {
        const c = state.trades.filter((t) => t.source === 'bybit' && accOf(t) === acc.id && t.category === category && t.symbol === r.symbol && t.side === side && t.closedAt <= fill.time + 1000).sort((a, b) => b.closedAt - a.closedAt)[0];
        if (c) {
          if (info?.openedAt && c.openedAt) { if (Math.abs(c.openedAt - info.openedAt) < 2000) target = c; }
          else if (Math.abs(c.fills[0].entryPrice - fill.entryPrice) <= Math.abs(fill.entryPrice) * 1e-7 && fill.time - c.closedAt < 3 * DAY) target = c;
        }
      }
      if (target) {
        target.fills.push(fill); aggregate(target);
        if (info) { target.fees = +info.fees.toFixed(8); target.funding = +info.funding.toFixed(8); }
        target.updatedAt = Date.now(); touched.add(target.id);
      } else {
        const t = { id: uid('t_'), source: 'bybit', accountId: acc.id, category, symbol: r.symbol, side, status: 'closed', fills: [fill], openedAt: info?.openedAt || null,
          fees: info ? +info.fees.toFixed(8) : 0, funding: info ? +info.funding.toFixed(8) : 0, ...emptyJournal(), createdAt: Date.now(), updatedAt: Date.now() };
        aggregate(t); state.trades.push(t); created++; touched.add(t.id);
      }
    }
    for (const id of touched) {
      const t = state.trades.find((x) => x.id === id);
      const key = draftKey(accOf(t), t.category, t.symbol, t.side);
      const d = state.drafts[key];
      if (d && (!d.openedAt || d.openedAt <= t.closedAt + 60000)) {
        applyDraft(t, d);
        if (!openKeys.has(key)) delete state.drafts[key];
      }
    }
    return created;
  }
  let syncQueued = null;
  async function runSync({ full = false, accountId = null } = {}) {
    if (sync.running) {
      // poczekaj na bieżący sync i uruchom kolejny (np. nowe konto dodane w trakcie)
      const q = syncQueued || { full: false, accounts: new Set() };
      q.full = q.full || full; q.accounts.add(accountId || '*');
      syncQueued = q;
      return sync;
    }
    const accs = accounts().filter((a) => keyed(a) && (!accountId || a.id === accountId));
    if (!accs.length) throw new Error('Brak kluczy API – dodaj konto w Ustawieniach.');
    setSync({ running: true, progress: 0, step: 'Łączenie z Bybit…', lastError: null, imported: 0 });
    try {
      await detectTransport();
      await syncTime();
      const now = Date.now();
      const histStart = now - Math.min(730, state.settings.historyDays || 730) * DAY + DAY;
      state.meta.lastSyncEnd = state.meta.lastSyncEnd || {};
      let total = 0;
      const jobs = accs.flatMap((acc) => (acc.categories?.length ? acc.categories : ['linear']).map((cat) => [acc, cat]));
      for (let ji = 0; ji < jobs.length; ji++) {
        const [acc, cat] = jobs[ji];
        const openKeys = new Set([...(runtimes.get(acc.id)?.positions.values() || [])].map((p) => p.key));
        const ls = (state.meta.lastSyncEnd[acc.id] = state.meta.lastSyncEnd[acc.id] || {});
        const last = ls[cat];
        const start = full || !last ? histStart : Math.max(histStart, last - 2 * DAY);
        const execStart = full || !last ? histStart : Math.max(histStart, last - 14 * DAY);
        const base = ji / jobs.length, span = 1 / jobs.length;
        const label = accs.length > 1 ? `${acc.name}: ` : '';
        setSync({ step: `${label}egzekucje…` });
        storeExecutions(acc, cat, await windowed(acc, '/v5/execution/list', { category: cat }, execStart, now, (p) => setSync({ progress: base + span * 0.5 * p })));
        setSync({ step: `${label}zamknięte pozycje…` });
        const closed = await windowed(acc, '/v5/position/closed-pnl', { category: cat }, start, now, (p) => setSync({ progress: base + span * (0.5 + 0.5 * p) }));
        total += importClosedPnl(acc, cat, closed, buildExecIndex(), openKeys);
        ls[cat] = now;
      }
      state.meta.lastSync = Date.now();
      for (const rt of runtimes.values()) { evalWallet(rt, true); }
      emit('wallets', allWallets());
      save();
      await hydrateAll();
      setSync({ running: false, progress: 1, step: 'Gotowe', lastRun: Date.now(), imported: total });
      runQueued();
      return sync;
    } catch (e) {
      setSync({ running: false, step: 'Błąd', lastError: e.message, lastRun: Date.now() });
      runQueued();
      throw e;
    }
  }
  function runQueued() {
    if (!syncQueued) return;
    const q = syncQueued; syncQueued = null;
    const one = q.accounts.size === 1 && !q.accounts.has('*') ? [...q.accounts][0] : null;
    setTimeout(() => runSync({ full: q.full, accountId: one }).catch(() => {}), 300);
  }
  function recomputeOpenTimes() {
    const idx = buildExecIndex();
    let n = 0;
    for (const t of state.trades) {
      if (t.source !== 'bybit') continue;
      const info = findOpenInfo(idx, accOf(t), t.category, t.symbol, t.side, t.fills[0].time);
      if (info) { t.openedAt = info.openedAt; t.fees = +info.fees.toFixed(8); t.funding = +info.funding.toFixed(8); n++; }
    }
    save();
    return n;
  }
  let syncTimer = null;
  function scheduleSync() {
    clearInterval(syncTimer);
    const m = Number(state.settings.autoSyncMinutes);
    if (m > 0) syncTimer = setInterval(() => { if (accounts().some(keyed)) runSync().catch(() => {}); }, m * 60000);
  }

  // ---------------- LIVE (WebSocket) – osobny "runtime" dla każdego konta ----------------
  const runtimes = new Map();
  const HIDDEN_STOP = new Set(['TakeProfit', 'StopLoss', 'TrailingStop']); // TP/SL całej pozycji – rysowane z pozycji
  const ACTIVE = new Set(['New', 'PartiallyFilled', 'Untriggered']);
  const allPositions = () => [...runtimes.values()].flatMap((r) => [...r.positions.values()]);
  const allOrders = () => [...runtimes.values()].flatMap((r) => [...r.orders.values()]);
  const allWallets = () => Object.fromEntries([...runtimes.values()].filter((r) => r.wallet).map((r) => [r.acc.id, r.wallet]));
  const allConns = () => Object.fromEntries([...runtimes.values()].map((r) => [r.acc.id, r.conn]));
  let pushPT = null;
  const pushPositions = () => { if (pushPT) return; pushPT = setTimeout(() => { pushPT = null; emit('positions', allPositions()); }, 500); };
  const pushOrders = () => emit('orders', allOrders());
  function normWallet(w, prev) {
    const usdt = (w.coin || []).find((c) => c.coin === 'USDT');
    return {
      usdtBalance: usdt ? num(usdt.walletBalance) : prev?.usdtBalance ?? null,
      usdtEquity: usdt ? num(usdt.equity) : prev?.usdtEquity ?? null,
      accountType: w.accountType, totalEquity: num(w.totalEquity) || num(usdt?.equity), walletBalance: num(w.totalWalletBalance) || num(usdt?.walletBalance),
      availableBalance: num(w.totalAvailableBalance) || num(usdt?.availableToWithdraw), unrealisedPnl: num(w.totalPerpUPL) || num(usdt?.unrealisedPnl),
      initialMargin: num(w.totalInitialMargin), updatedAt: Date.now(),
    };
  }
  // ---- eval: saldo z Bybit na żywo (baza = saldo USDT w chwili startu evala, snapshot salda na początek dnia) ----
  function evalDayStart(ev, ms) {
    const [hh, mm] = String(ev.reset || '00:00').split(':').map(Number);
    const d = new Date(ms); d.setUTCHours(hh || 0, mm || 0, 0, 0);
    if (d.getTime() > ms) d.setTime(d.getTime() - DAY);
    return d.getTime();
  }
  const realizedSince = (accId, ms) => state.trades.filter((t) => accOf(t) === accId && t.closedAt >= ms).reduce((s, t) => s + (Number(t.pnl) || 0), 0);
  function evalWallet(rt, reestimate = false) {
    const acc = rt.acc, ev = acc.eval, w = rt.wallet;
    if (!ev || !w || w.usdtBalance === null || w.usdtBalance === undefined) return;
    if (ev.walletBase === null || ev.walletBase === undefined || (reestimate && ev.walletBaseEst)) {
      ev.walletBase = +(w.usdtBalance - realizedSince(acc.id, ev.startDate || 0)).toFixed(6); ev.walletBaseEst = true; save();
    }
    const ds = evalDayStart(ev, Date.now());
    state.meta.evalDay = state.meta.evalDay || {};
    let d = state.meta.evalDay[acc.id];
    if (!d || d.dayStart !== ds || (reestimate && d.est)) {
      const exact = !d || d.dayStart !== ds ? Date.now() - ds < 3 * 60000 : false;
      // nowy eval rozpoczęty dziś: dzień liczymy od salda startowego
      const since = Math.max(ds, ev.startDate || 0);
      d = state.meta.evalDay[acc.id] = { dayStart: ds, wallet: exact ? w.usdtBalance : +(w.usdtBalance - realizedSince(acc.id, since)).toFixed(6), est: !exact };
      if ((ev.startDate || 0) > ds && !ev.walletBaseEst) { d.wallet = ev.walletBase; d.est = false; }
      save();
    }
    w.evalBase = ev.walletBase; w.evalBaseEst = !!ev.walletBaseEst; w.evalDay = d;
  }
  function ensureDraft(pos) {
    let d = state.drafts[pos.key];
    if (!d) d = state.drafts[pos.key] = { key: pos.key, accountId: pos.accountId, category: pos.category, symbol: pos.symbol, side: pos.side, openedAt: Date.now(), ...emptyJournal() };
    let ch = false;
    if (pos.stopLoss && d.autoStopLoss !== pos.stopLoss) { d.autoStopLoss = pos.stopLoss; ch = true; }
    if (pos.takeProfit && d.autoTakeProfit !== pos.takeProfit) { d.autoTakeProfit = pos.takeProfit; ch = true; }
    if (pos.stopLoss && !d.initialStopLoss) { d.initialStopLoss = pos.stopLoss; ch = true; }
    if (d.maxUpnl === undefined || pos.unrealisedPnl > d.maxUpnl) { d.maxUpnl = pos.unrealisedPnl; ch = true; }
    if (d.minUpnl === undefined || pos.unrealisedPnl < d.minUpnl) { d.minUpnl = pos.unrealisedPnl; ch = true; }
    if (ch) save();
  }

  function makeRuntime(acc) {
    const rt = { acc, positions: new Map(), orders: new Map(), wallet: null, conn: { private: 'off', public: 'off', error: null } };
    let priv = null, pubs = {}, pubSubs = {}, restT, pingT, reconT, stopped = true, backoff = 1000;
    const setConn = (p) => { Object.assign(rt.conn, p); emit('conn', allConns()); };
    const normOrder = (o, cat) => ({ id: o.orderId, accountId: acc.id, category: o.category || cat, symbol: o.symbol, side: o.side, type: o.orderType, price: num(o.price), trigger: num(o.triggerPrice),
      qty: num(o.qty), filled: num(o.cumExecQty), status: o.orderStatus, stopType: o.stopOrderType || '', reduceOnly: !!o.reduceOnly, positionIdx: o.positionIdx });
    rt.upsertOrder = (o, cat) => {
      if (!ACTIVE.has(o.orderStatus) || HIDDEN_STOP.has(o.stopOrderType)) rt.orders.delete(o.orderId);
      else rt.orders.set(o.orderId, normOrder(o, cat));
    };
    function normalize(p, category) {
      const side = p.side === 'Buy' ? 'Long' : p.side === 'Sell' ? 'Short' : '';
      return {
        key: draftKey(acc.id, category, p.symbol, side), accountId: acc.id, category, symbol: p.symbol, side, size: num(p.size), positionIdx: p.positionIdx,
        entryPrice: num(p.avgPrice || p.entryPrice), markPrice: num(p.markPrice), liqPrice: num(p.liqPrice), leverage: num(p.leverage),
        positionValue: num(p.positionValue), unrealisedPnl: num(p.unrealisedPnl), takeProfit: num(p.takeProfit), stopLoss: num(p.stopLoss),
        positionIM: num(p.positionIM || p.positionMargin), updatedTime: num(p.updatedTime),
      };
    }
    function upsert(pos) {
      if (!pos.side || !pos.size) return;
      const prev = rt.positions.get(pos.key);
      if (prev && !pos.markPrice) pos.markPrice = prev.markPrice;
      rt.positions.set(pos.key, pos);
      ensureDraft(pos);
      subscribeTicker(pos.category, pos.symbol);
    }
    function onClosed(pos) {
      rt.positions.delete(pos.key);
      emit('positionClosed', pos);
      for (const d of [1500, 5000, 15000, 45000]) setTimeout(() => runSync({ accountId: acc.id }).catch(() => {}), d);
    }
    rt.handlePositions = (list) => {
      for (const raw of list) {
        const cat = raw.category || 'linear';
        const pos = normalize(raw, cat);
        if (!pos.size) {
          for (const p of [...rt.positions.values()]) if (p.category === cat && p.symbol === raw.symbol && (raw.positionIdx === undefined || p.positionIdx === raw.positionIdx)) onClosed(p);
        } else {
          for (const [k, p] of [...rt.positions]) if (p.category === cat && p.symbol === pos.symbol && p.positionIdx === pos.positionIdx && k !== pos.key) onClosed(p);
          upsert(pos);
        }
      }
      pushPositions();
    };
    rt.restRefresh = async () => {
      if (!keyed(acc)) return;
      const cats = acc.categories?.length ? acc.categories : ['linear'];
      try {
        const seen = new Set();
        for (const cat of cats) for (const raw of await positionsRest(acc, cat)) { const p = normalize(raw, cat); if (p.size > 0) { upsert(p); seen.add(p.key); } }
        for (const [k, p] of [...rt.positions]) if (!seen.has(k)) onClosed(p);
        pushPositions();
        try {
          const fresh = new Map();
          for (const cat of cats) {
            const list = await paged(acc, '/v5/order/realtime', cat === 'linear' ? { category: cat, settleCoin: 'USDT', limit: 50 } : { category: cat, limit: 50 });
            for (const o of list) if (ACTIVE.has(o.orderStatus) && !HIDDEN_STOP.has(o.stopOrderType)) fresh.set(o.orderId, normOrder(o, cat));
          }
          rt.orders.clear(); for (const [k, v] of fresh) rt.orders.set(k, v);
          pushOrders();
        } catch {}
        const w = await walletRest(acc);
        if (w) { rt.wallet = normWallet(w, rt.wallet); evalWallet(rt); emit('wallets', allWallets()); }
      } catch (e) {
        if (e.code !== 'NO_TRANSPORT') setConn({ error: e.message });
      }
    };
    async function connectPrivate() {
      if (stopped || !keyed(acc)) return;
      setConn({ private: 'connecting' });
      let ws;
      try { ws = new WebSocket(ep(acc).wsPrivate); } catch (e) { setConn({ private: 'error', error: e.message }); return; }
      priv = ws;
      ws.onopen = async () => {
        const expires = Date.now() + timeOffset + 10000;
        ws.send(JSON.stringify({ op: 'auth', args: [acc.apiKey, expires, await hmac(acc.apiSecret, 'GET/realtime' + expires)] }));
      };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.op === 'auth') {
          if (m.success) { backoff = 1000; setConn({ private: 'live', error: null }); ws.send(JSON.stringify({ op: 'subscribe', args: ['position', 'execution', 'wallet', 'order'] })); }
          else { setConn({ private: 'error', error: 'WebSocket auth: ' + (m.ret_msg || 'odrzucono – sprawdź klucze') }); ws.close(); }
          return;
        }
        if (m.topic === 'position') rt.handlePositions(m.data || []);
        else if (m.topic === 'wallet' && m.data?.[0]) { rt.wallet = normWallet(m.data[0], rt.wallet); evalWallet(rt); emit('wallets', allWallets()); }
        else if (m.topic === 'order') { for (const o of m.data || []) rt.upsertOrder(o, o.category); pushOrders(); }
        else if (m.topic === 'execution') {
          for (const e of m.data || []) if (e.execId && !executions[e.execId]) executions[e.execId] = { a: acc.id, c: e.category || 'linear', s: e.symbol, side: e.side, q: num(e.execQty), p: num(e.execPrice), f: num(e.execFee), t: num(e.execTime), type: e.execType, o: e.orderId };
          saveExecutions();
          if ((m.data || []).some((e) => num(e.closedSize) > 0)) { clearTimeout(rt.closeSyncT); rt.closeSyncT = setTimeout(() => runSync({ accountId: acc.id }).catch(() => {}), 2500); }
          emit('execution', (m.data || []).map((e) => ({ accountId: acc.id, symbol: e.symbol, side: e.side, qty: num(e.execQty), price: num(e.execPrice), type: e.execType, time: num(e.execTime), closedSize: num(e.closedSize) })));
        }
      };
      ws.onclose = () => {
        if (priv === ws) priv = null;
        if (stopped) return setConn({ private: 'off' });
        setConn({ private: 'reconnecting' });
        reconT = setTimeout(connectPrivate, backoff);
        backoff = Math.min(backoff * 2, 30000);
      };
      ws.onerror = () => setConn({ error: 'Błąd WebSocket' });
    }
    function connectPublic(cat) {
      if (stopped) return;
      const ws = new WebSocket(`${ep(acc).wsPublic}/${cat}`);
      pubs[cat] = ws;
      ws.onopen = () => { const syms = [...(pubSubs[cat] || [])]; if (syms.length) ws.send(JSON.stringify({ op: 'subscribe', args: syms.map((x) => 'tickers.' + x) })); setConn({ public: 'live' }); };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (!m.topic?.startsWith('tickers.') || !m.data) return;
        const mark = num(m.data.markPrice);
        if (!mark) return;
        for (const p of rt.positions.values()) {
          if (p.symbol !== m.data.symbol || p.category !== cat) continue;
          const dir = p.side === 'Long' ? 1 : -1;
          p.markPrice = mark;
          p.unrealisedPnl = cat === 'inverse' ? dir * p.size * (1 / p.entryPrice - 1 / mark) : dir * (mark - p.entryPrice) * p.size;
          p.positionValue = cat === 'inverse' ? p.size / mark : p.size * mark;
          ensureDraft(p);
        }
        pushPositions();
      };
      ws.onclose = () => { if (pubs[cat] === ws) delete pubs[cat]; if (!stopped) setTimeout(() => connectPublic(cat), 3000); };
    }
    function subscribeTicker(cat, sym) {
      pubSubs[cat] = pubSubs[cat] || new Set();
      if (pubSubs[cat].has(sym)) return;
      pubSubs[cat].add(sym);
      const ws = pubs[cat];
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ op: 'subscribe', args: ['tickers.' + sym] }));
      else if (!ws) connectPublic(cat);
    }
    rt.start = () => {
      rt.stop();
      if (!state.settings.liveTracking || !keyed(acc)) { setConn({ private: 'off', error: keyed(acc) ? null : 'Brak kluczy API' }); return; }
      stopped = false;
      connectPrivate();
      rt.restRefresh();
      restT = setInterval(rt.restRefresh, acc.eval ? 10000 : 30000);
      pingT = setInterval(() => {
        const msg = JSON.stringify({ op: 'ping' });
        if (priv?.readyState === 1) priv.send(msg);
        for (const ws of Object.values(pubs)) if (ws.readyState === 1) ws.send(msg);
      }, 20000);
    };
    rt.stop = () => {
      stopped = true;
      clearInterval(restT); clearInterval(pingT); clearTimeout(reconT);
      try { priv?.close(); } catch {}
      priv = null;
      for (const k of Object.keys(pubs)) { try { pubs[k].close(); } catch {} delete pubs[k]; }
      pubSubs = {};
      rt.positions.clear();
      rt.orders.clear();
    };
    return rt;
  }
  function startLive() {
    for (const rt of runtimes.values()) rt.stop();
    runtimes.clear();
    for (const acc of accounts()) { const rt = makeRuntime(acc); runtimes.set(acc.id, rt); rt.start(); }
    emit('positions', allPositions()); pushOrders(); emit('conn', allConns()); emit('wallets', allWallets());
  }
  const restRefreshAll = () => Promise.all([...runtimes.values()].map((r) => r.restRefresh()));

  // ---------------- świece do wykresu ----------------
  const klineCache = new Map();
  async function kline(q) {
    const { category = 'linear', symbol, interval = '15', start, end } = q;
    const key = [category, symbol, interval, start, end].join('|');
    if (klineCache.has(key)) return klineCache.get(key);
    let data;
    try {
      const r = await bybitGet(null, '/v5/market/kline', { category: category === 'spot' ? 'spot' : category, symbol, interval, start, end, limit: 1000 }, false);
      data = (r.list || []).map((k) => ({ time: Math.floor(Number(k[0]) / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] })).reverse();
    } catch (e) {
      // zapas: publiczne dane Binance (działają w przeglądarce bez proxy)
      const iv = { 1: '1m', 3: '3m', 5: '5m', 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h', 360: '6h', 720: '12h', D: '1d' }[interval] || '15m';
      const url = category === 'spot' ? 'https://api.binance.com/api/v3/klines' : category === 'inverse' ? 'https://dapi.binance.com/dapi/v1/klines' : 'https://fapi.binance.com/fapi/v1/klines';
      const sym = category === 'inverse' ? symbol.replace(/USD$/, 'USD_PERP') : symbol;
      const r = await fetch(`${url}?symbol=${encodeURIComponent(sym)}&interval=${iv}&startTime=${start}&endTime=${end}&limit=1500`);
      if (!r.ok) throw new Error('brak danych świec (Bybit: ' + e.message + ')');
      data = (await r.json()).map((k) => ({ time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
    }
    klineCache.set(key, data);
    return data;
  }

  // ---------------- API router (te same ścieżki co wcześniej na serwerze) ----------------
  const EDITABLE = ['notes', 'setup', 'tags', 'mistakes', 'emotions', 'rating', 'stopLoss', 'takeProfit', 'risk', 'timeframe', 'followedPlan', 'mfe', 'mae', 'favorite', 'lesson', 'exitReason', 'invalidation', 'drawings'];
  const MANUAL = ['resultR', 'chartTime', 'backtest', 'symbol', 'side', 'qty', 'entryPrice', 'exitPrice', 'entryValue', 'pnl', 'fees', 'funding', 'leverage', 'openedAt', 'closedAt', 'category', 'status', 'exchange'];
  const mask = (k) => (k ? k.slice(0, 4) + '•••' + k.slice(-3) : '');
  function publicAccount(a) {
    const { apiKey, apiSecret, ...rest } = a;
    return { ...rest, hasKeys: !!(apiKey && apiSecret), apiKeyMasked: mask(apiKey) };
  }
  function publicSettings() {
    const s = { ...state.settings };
    s.accounts = accounts().map(publicAccount);
    s.hasKeys = accounts().some(keyed);
    s.transport = transport ? transport.name : null;
    return s;
  }
  const ACC_FIELDS = ['name', 'network', 'customRestUrl', 'categories', 'eval', 'color', 'kind'];
  const target = (type, id) => (type === 'trade' ? state.trades.find((x) => x.id === id) : state.drafts[id]);
  const notFound = () => { throw new Error('Nie znaleziono'); };

  async function route(method, path, body) {
    const [p, qs] = path.split('?');
    const q = Object.fromEntries(new URLSearchParams(qs || ''));
    const seg = p.replace(/^\/api\//, '').split('/').map(decodeURIComponent);
    const [a, b, c, d] = seg;
    const M = method.toUpperCase();

    if (a === 'settings') {
      if (M === 'GET') return publicSettings();
      const s = state.settings;
      for (const [k, v] of Object.entries(body)) if (k in DEFAULT_SETTINGS) s[k] = typeof v === 'string' ? v.trim() : v;
      save();
      scheduleSync();
      if ('proxyUrl' in body) transport = null;
      if ('liveTracking' in body || 'proxyUrl' in body) startLive();
      return publicSettings();
    }
    if (a === 'accounts') {
      if (M === 'POST') {
        const acc = { id: accounts().length || body.kind === 'backtest' ? uid(body.kind === 'backtest' ? 'bt_' : 'acc_') : 'main', name: 'Konto', network: 'mainnet', customRestUrl: '', categories: ['linear'], eval: null, apiKey: '', apiSecret: '', createdAt: Date.now() };
        for (const k of ACC_FIELDS) if (k in body) acc[k] = body[k];
        if (body.apiKey) acc.apiKey = String(body.apiKey).trim();
        if (body.apiSecret) acc.apiSecret = String(body.apiSecret).trim();
        state.accounts.push(acc); save(); startLive();
        return publicAccount(acc);
      }
      const acc = getAcc(b);
      if (!acc || acc.id !== b) notFound();
      if (M === 'PUT') {
        const netCh = 'network' in body && body.network !== acc.network;
        if (body.eval && acc.eval && !body.evalReset) {
          for (const k of ['walletBase', 'walletBaseEst', 'history']) if (!(k in body.eval) && k in acc.eval) body.eval[k] = acc.eval[k];
          if (body.eval.startDate !== acc.eval.startDate) { body.eval.walletBase = null; if (state.meta.evalDay) delete state.meta.evalDay[acc.id]; }
        }
        for (const k of ACC_FIELDS) if (k in body) acc[k] = body[k];
        if (body.evalReset && acc.eval) {
          const w = runtimes.get(acc.id)?.wallet;
          acc.eval.walletBase = w?.usdtBalance ?? null; acc.eval.walletBaseEst = w?.usdtBalance === null || w?.usdtBalance === undefined;
          state.meta.evalDay = state.meta.evalDay || {};
          delete state.meta.evalDay[acc.id];
          const rt = runtimes.get(acc.id);
          if (rt?.wallet) { evalWallet(rt); emit('wallets', allWallets()); }
        }
        if (body.apiKey) acc.apiKey = String(body.apiKey).trim();
        if (body.apiSecret) acc.apiSecret = String(body.apiSecret).trim();
        if (body.clearKeys) { acc.apiKey = ''; acc.apiSecret = ''; }
        if (netCh || body.apiKey || body.apiSecret) { state.meta.lastSyncEnd = state.meta.lastSyncEnd || {}; delete state.meta.lastSyncEnd[acc.id]; }
        save();
        if (netCh || body.apiKey || body.apiSecret || body.clearKeys || 'categories' in body) startLive();
        return publicAccount(acc);
      }
      if (M === 'DELETE') {
        state.accounts = accounts().filter((x) => x.id !== acc.id);
        if (body.deleteTrades) state.trades = state.trades.filter((t) => accOf(t) !== acc.id);
        save(); startLive();
        return { ok: true };
      }
    }
    if (a === 'bybit' && b === 'test') {
      const acc = getAcc(body.accountId);
      if (!keyed(acc)) throw new Error('To konto nie ma kluczy API.');
      const t = await detectTransport(true);
      await syncTime();
      const info = await bybitGet(acc, '/v5/user/query-api');
      let w = null; try { w = await walletRest(acc); } catch {}
      acc.readOnly = info.readOnly === 1; save();
      return { ok: true, transport: t.name, readOnly: info.readOnly === 1, uid: info.userID, expiredAt: info.expiredAt, equity: w ? Number(w.totalEquity) : null };
    }
    if (a === 'proxy' && b === 'test') {
      const t = await detectTransport(true);
      return { ok: true, transport: t.name };
    }
    if (a === 'sync') {
      if (M === 'GET') return { ...sync, lastSync: state.meta.lastSync };
      runSync({ full: !!body?.full, accountId: body?.accountId || null }).catch(() => {});
      return { ...sync, running: true };
    }
    if (a === 'recompute') return { updated: recomputeOpenTimes() };

    if (a === 'trades') {
      if (!b) {
        if (M === 'GET') return state.trades;
        if (!body.symbol) throw new Error('Podaj symbol');
        const t = { id: uid('t_'), source: 'manual', accountId: body.accountId || 'main', status: 'closed', category: 'linear', fills: [], ...emptyJournal(), createdAt: Date.now(), updatedAt: Date.now() };
        for (const k of [...EDITABLE, ...MANUAL]) if (k in body) t[k] = body[k];
        t.symbol = String(t.symbol).toUpperCase().trim();
        t.closedAt = t.closedAt || Date.now();
        state.trades.push(t); save();
        return t;
      }
      const i = state.trades.findIndex((x) => x.id === b);
      if (i < 0) notFound();
      const t = state.trades[i];
      if (M === 'GET') return t;
      if (M === 'PUT') {
        const allowed = t.source === 'bybit' ? [...EDITABLE, 'openedAt'] : [...EDITABLE, ...MANUAL];
        for (const k of allowed) if (k in body) t[k] = body[k];
        t.updatedAt = Date.now(); save();
        return t;
      }
      if (M === 'DELETE') {
        state.trades.splice(i, 1);
        if (t.source === 'bybit') { state.meta.deleted = state.meta.deleted || []; for (const f of t.fills) state.meta.deleted.push(f.orderId + ':' + f.time); }
        for (const s of t.screenshots || []) await removeShotData(s);
        save();
        return { ok: true };
      }
    }
    if (a === 'live') {
      if (b === 'refresh') await restRefreshAll();
      return { positions: allPositions(), orders: allOrders(), wallets: allWallets(), drafts: state.drafts, conns: allConns() };
    }
    if (a === 'drafts') {
      const dr = state.drafts[b] || (state.drafts[b] = { key: b, openedAt: Date.now(), ...emptyJournal() });
      for (const k of EDITABLE) if (k in body) dr[k] = body[k];
      save();
      return dr;
    }
    if ((a === 'trade' || a === 'draft') && c === 'screenshots') {
      const t = target(a, b) || notFound();
      t.screenshots = t.screenshots || [];
      if (M === 'POST') {
        const files = body.getAll('files');
        for (const f of files) {
          if (!f.type?.startsWith('image/')) continue;
          const id = uid('s_');
          await imgPut(id, f);
          const s = { id, caption: body.get('caption') || '', kind: body.get('kind') || 'chart', addedAt: Date.now() };
          await hydrateShot(s);
          t.screenshots.push(s);
        }
      } else {
        const i = t.screenshots.findIndex((x) => x.id === d);
        if (i >= 0 && M === 'PUT') t.screenshots[i].caption = body.caption || '';
        if (i >= 0 && M === 'DELETE') { const [s] = t.screenshots.splice(i, 1); await removeShotData(s); }
      }
      save();
      return t.screenshots;
    }
    if ((a === 'trade' || a === 'draft') && c === 'screenshot-url') {
      const t = target(a, b) || notFound();
      let u = String(body.url || '').trim();
      if (!/^https?:\/\//.test(u)) throw new Error('Nieprawidłowy link');
      const m = u.match(/tradingview\.com\/x\/([A-Za-z0-9]+)/);
      if (m) u = `https://s3.tradingview.com/snapshots/${m[1][0].toLowerCase()}/${m[1]}.png`;
      const s = { id: uid('s_'), remote: u, url: u, source: body.url, caption: '', kind: 'chart', addedAt: Date.now() };
      // spróbuj zapisać kopię lokalnie (działa, jeśli serwer obrazka pozwala na CORS)
      try { const r = await fetch(u); if (r.ok && (r.headers.get('content-type') || '').startsWith('image/')) { await imgPut(s.id, await r.blob()); delete s.remote; await hydrateShot(s); } } catch {}
      t.screenshots = t.screenshots || [];
      t.screenshots.push(s);
      save();
      return t.screenshots;
    }
    if (a === 'kline') return kline(q);
    if (a === 'orders') return allOrders();
    if (a === 'executions') {
      const from = Number(q.from || 0);
      return Object.values(executions).filter((e) => e.s === q.symbol && (e.a || 'main') === (q.account || 'main') && (!q.category || e.c === q.category) && e.type !== 'Funding' && e.t >= from)
        .sort((x, y) => x.t - y.t).slice(-300).map((e) => ({ time: e.t, side: e.side, price: e.p, qty: e.q }));
    }
    if (a === 'layouts') {
      state.layouts = state.layouts || {};
      if (M === 'GET') return b ? (state.layouts[b] || { drawings: [] }) : state.layouts;
      const l = state.layouts[b] || (state.layouts[b] = { drawings: [] });
      for (const k of ['drawings', 'invalidation', 'stopLoss', 'takeProfit', 'note']) if (k in body) l[k] = body[k];
      save();
      return l;
    }
    if (a === 'trade') {
      const cat = body.category || 'linear';
      const acc = getAcc(body.accountId);
      const bybitPostAcc = (path, req) => bybitPost(acc, path, req);
      if (b === 'tpsl') {
        const req = { category: cat, symbol: body.symbol, positionIdx: body.positionIdx ?? 0, tpslMode: 'Full' };
        if ('stopLoss' in body) req.stopLoss = String(body.stopLoss || 0);
        if ('takeProfit' in body) req.takeProfit = String(body.takeProfit || 0);
        return bybitPostAcc('/v5/position/trading-stop', req);
      }
      if (b === 'cancel') return bybitPostAcc('/v5/order/cancel', { category: cat, symbol: body.symbol, orderId: body.orderId });
      if (b === 'amend') {
        const req = { category: cat, symbol: body.symbol, orderId: body.orderId };
        if (body.price) req.price = String(body.price);
        if (body.triggerPrice) req.triggerPrice = String(body.triggerPrice);
        return bybitPostAcc('/v5/order/amend', req);
      }
      if (b === 'close') {
        return bybitPostAcc('/v5/order/create', { category: cat, symbol: body.symbol, side: body.side === 'Long' ? 'Sell' : 'Buy', orderType: 'Market', qty: String(body.qty), reduceOnly: true, positionIdx: body.positionIdx ?? 0 });
      }
    }
    if (a === 'restore') return restore(body);
    throw new Error('Nieznana ścieżka: ' + path);
  }

  // ---------------- eksport / backup ----------------
  function download(name, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const today = () => new Date().toISOString().slice(0, 10);
  function exportCsv() {
    const cols = ['symbol', 'side', 'category', 'source', 'openedAt', 'closedAt', 'qty', 'entryPrice', 'exitPrice', 'pnl', 'fees', 'funding', 'leverage', 'stopLoss', 'takeProfit', 'risk', 'setup', 'tags', 'mistakes', 'emotions', 'rating', 'notes', 'lesson'];
    const esc = (v) => { if (v === null || v === undefined) return ''; if (Array.isArray(v)) v = v.join('|'); v = String(v); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const rows = state.trades.slice().sort((x, y) => x.closedAt - y.closedAt).map((t) => cols.map((c) => (c.endsWith('At') && t[c] ? new Date(t[c]).toISOString() : esc(t[c]))).join(','));
    download(`dziennik-${today()}.csv`, new Blob(['﻿' + cols.join(',') + '\n' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }));
  }
  const blobToDataUrl = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
  async function backup() {
    const images = {};
    for (const id of await imgKeys()) { const b = await imgGet(id); if (b) images[id] = await blobToDataUrl(b); }
    const settings = { ...state.settings, accounts: accounts().map(({ apiKey, apiSecret, ...a }) => a) };
    const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'url' ? undefined : v)));
    download(`dziennik-backup-${today()}.json`, new Blob([JSON.stringify({ version: 2, exportedAt: Date.now(), trades: strip(state.trades), drafts: strip(state.drafts), settings, meta: { deleted: state.meta.deleted || [] }, images })], { type: 'application/json' }));
    state.meta.lastBackup = Date.now(); save();
  }
  async function restore(b) {
    if (typeof b === 'string') b = JSON.parse(b);
    if (!b || !Array.isArray(b.trades)) throw new Error('Nieprawidłowy plik backupu');
    for (const [id, dataUrl] of Object.entries(b.images || {})) await imgPut(id, await (await fetch(dataUrl)).blob());
    const ids = new Set(state.trades.map((t) => t.id));
    let added = 0;
    for (const t of b.trades) if (!ids.has(t.id)) { state.trades.push(t); added++; }
    for (const [k, d] of Object.entries(b.drafts || {})) if (!state.drafts[k]) state.drafts[k] = d;
    for (const a of b.settings?.accounts || []) if (!accounts().some((x) => x.id === a.id)) state.accounts.push({ ...a, apiKey: '', apiSecret: '' });
    if (b.settings) for (const k of ['setups', 'mistakes', 'emotions', 'startBalance', 'currency']) if (b.settings[k] !== undefined) state.settings[k] = b.settings[k];
    if (b.meta?.deleted) state.meta.deleted = [...new Set([...(state.meta.deleted || []), ...b.meta.deleted])];
    await hydrateAll();
    save();
    return { added };
  }

  // ---------------- demo ----------------
  function loadDemo() {
    const syms = { BTCUSDT: 95000, ETHUSDT: 3400, SOLUSDT: 180, XRPUSDT: 2.2, DOGEUSDT: 0.32, LINKUSDT: 19 };
    const notes = ['Czyste wybicie z konsolidacji na 15m, wolumen potwierdził.', 'Retest poziomu po wybiciu, wejście na reakcji. SL pod knotem.', 'Za wcześnie wszedłem – nie poczekałem na zamknięcie świecy.', 'Sweep płynności pod dołkiem z Azji i powrót do range.', 'FOMO po dużej zielonej świecy. Bez planu.', ''];
    const s = state.settings, now = Date.now(), R = Math.random;
    for (let i = 0; i < 120; i++) {
      const sym = Object.keys(syms)[Math.floor(R() * 6)];
      const base = syms[sym] * (0.85 + R() * 0.3), side = R() > 0.45 ? 'Long' : 'Short', win = R() < 0.52;
      const move = base * (0.003 + R() * 0.025) * (win ? 1 : -0.7);
      const entry = +base.toPrecision(6), exit = +(side === 'Long' ? entry + move : entry - move).toPrecision(6);
      const notional = 500 + R() * 4500, qty = +(notional / entry).toPrecision(4), fees = notional * 0.0011;
      const pnl = +((side === 'Long' ? exit - entry : entry - exit) * qty - fees).toFixed(4);
      const closedAt = now - Math.floor(R() * 90 * DAY), openedAt = closedAt - Math.floor((5 + R() * 600) * 60000);
      state.trades.push({
        id: uid('t_'), source: 'demo', accountId: 'main', category: 'linear', symbol: sym, side, status: 'closed',
        fills: [{ orderId: uid(), qty, entryPrice: entry, exitPrice: exit, pnl, time: closedAt, openFee: fees / 2, closeFee: fees / 2, leverage: 10 }],
        qty, entryPrice: entry, exitPrice: exit, entryValue: entry * qty, pnl, fees: +fees.toFixed(4), funding: 0, leverage: 10, openedAt, closedAt,
        ...emptyJournal(), notes: notes[Math.floor(R() * notes.length)], setup: R() > 0.3 ? s.setups[Math.floor(R() * s.setups.length)] : '',
        tags: R() > 0.6 ? ['A+'] : [], mistakes: !win && R() > 0.5 ? [s.mistakes[Math.floor(R() * 4)]] : [],
        emotions: R() > 0.5 ? [s.emotions[Math.floor(R() * 4)]] : [], rating: Math.ceil(R() * 5),
        stopLoss: R() > 0.3 ? +(side === 'Long' ? entry - base * 0.012 : entry + base * 0.012).toPrecision(6) : null, timeframe: '15m', followedPlan: win ? 'yes' : 'partial',
        createdAt: now, updatedAt: now,
      });
    }
    save();
  }
  function clearDemo() { state.trades = state.trades.filter((t) => t.source !== 'demo'); save(); }

  // ---------------- init ----------------
  async function init() {
    const st = await kvGet('state').catch(() => null);
    if (st) {
      state = st; state.trades ||= []; state.drafts ||= {}; state.meta ||= {};
      const old = st.settings || {};
      if (!Array.isArray(state.accounts)) {
        // migracja z wersji z jednym kontem
        state.accounts = (old.apiKey || state.trades.length) ? [{ id: 'main', name: 'Główne konto', apiKey: old.apiKey || '', apiSecret: old.apiSecret || '', network: old.network || 'mainnet', customRestUrl: old.customRestUrl || '', categories: old.categories || ['linear'], eval: null, createdAt: Date.now() }] : [];
        const lse = state.meta.lastSyncEnd;
        if (lse && !lse.main && Object.keys(lse).some((k) => ['linear', 'inverse'].includes(k))) state.meta.lastSyncEnd = { main: lse };
      }
      for (const k of ['apiKey', 'apiSecret', 'network', 'customRestUrl', 'categories']) delete old[k];
      state.settings = { ...DEFAULT_SETTINGS, ...old };
    }
    executions = (await kvGet('executions').catch(() => null)) || {};
    await hydrateAll();
    try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch {}
    scheduleSync();
    startLive();
    if (accounts().some(keyed)) setTimeout(() => runSync().catch(() => {}), 1500);
    // po powrocie do karty: dociągnij zmiany
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && accounts().some(keyed) && Date.now() - (state.meta.lastSync || 0) > 120000) runSync().catch(() => {});
    });
  }

  return {
    init, route, exportCsv, backup, restore, loadDemo, clearDemo,
    subscribe: (fn) => { listeners.add(fn); fn({ type: 'hello', data: clone({ positions: allPositions(), orders: allOrders(), wallets: allWallets(), conns: allConns(), sync }) }); return () => listeners.delete(fn); },
    get lastBackup() { return state.meta.lastBackup; },
    get hasDemo() { return state.trades.some((t) => t.source === 'demo'); },
    // do testów
    _test: { setMock: (f) => { mockGet = f; }, setMockPost: (f) => { mockPost = f; }, get state() { return state; },
      handlePositions: (list, accId = 'main') => runtimes.get(accId)?.handlePositions(list), runtimes },
  };
})();
