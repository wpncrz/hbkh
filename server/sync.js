// Import historii z Bybit: closed PnL + egzekucje -> trejdy w dzienniku.
const db = require('./db');
const bus = require('./bus');
const { BybitClient } = require('./bybit');

const DAY = 24 * 3600 * 1000;
const status = { running: false, progress: 0, step: '', lastRun: null, lastError: null, imported: 0 };

const num = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v));
const posSide = (closingSide) => (closingSide === 'Sell' ? 'Long' : 'Short');
const draftKey = (category, symbol, side) => `${category}:${symbol}:${side}`;

function setStatus(patch) {
  Object.assign(status, patch);
  bus.emit('push', { type: 'sync', data: status });
}

function storeExecutions(category, list) {
  const ex = db.executions;
  let added = 0;
  for (const e of list) {
    if (ex[e.execId]) continue;
    ex[e.execId] = {
      c: category, s: e.symbol, side: e.side, q: num(e.execQty), p: num(e.execPrice), f: num(e.execFee),
      t: num(e.execTime), type: e.execType, o: e.orderId, cs: num(e.closedSize), val: num(e.execValue),
    };
    added++;
  }
  if (added) db.saveExecutions();
  return added;
}

// Indeks egzekucji per (kategoria, symbol), posortowany czasowo, z wyliczoną pozycją netto.
function buildExecIndex() {
  const idx = {};
  for (const e of Object.values(db.executions)) {
    const k = `${e.c}:${e.s}`;
    (idx[k] = idx[k] || []).push(e);
  }
  for (const k of Object.keys(idx)) {
    const arr = idx[k].sort((a, b) => a.t - b.t);
    let net = 0;
    for (const e of arr) {
      e._before = net;
      if (e.type !== 'Funding') net = +(net + (e.side === 'Buy' ? e.q : -e.q)).toFixed(10);
      e._after = net;
    }
  }
  return idx;
}

// Szuka momentu otwarcia pozycji (ostatnie przejście 0 -> ≠0 przed zamknięciem) + suma fee/funding.
function findOpenInfo(idx, category, symbol, side, closeTime) {
  const arr = idx[`${category}:${symbol}`];
  if (!arr || !arr.length) return null;
  const eps = 1e-9;
  let openIdx = -1;
  for (let i = 0; i < arr.length; i++) {
    const e = arr[i];
    if (e.t > closeTime + 3000) break;
    if (e.type === 'Funding') continue;
    if (Math.abs(e._before) < eps && Math.abs(e._after) > eps) {
      const dir = e._after > 0 ? 'Long' : 'Short';
      if (dir === side) openIdx = i; else openIdx = -1;
    }
    // przejście przez zero (flip) – nowa pozycja w przeciwnym kierunku
    if (e._before * e._after < 0) openIdx = (e._after > 0 ? 'Long' : 'Short') === side ? i : -1;
  }
  if (openIdx < 0) return null;
  const openedAt = arr[openIdx].t;
  let fees = 0, funding = 0, execCount = 0;
  for (let i = openIdx; i < arr.length && arr[i].t <= closeTime + 3000; i++) {
    const e = arr[i];
    if (e.type === 'Funding') funding += e.f; else { fees += e.f; execCount++; }
  }
  return { openedAt, fees, funding, execCount };
}

function recordToFill(r) {
  return {
    orderId: r.orderId,
    qty: num(r.closedSize) || num(r.qty),
    entryPrice: num(r.avgEntryPrice),
    exitPrice: num(r.avgExitPrice),
    entryValue: num(r.cumEntryValue),
    exitValue: num(r.cumExitValue),
    pnl: num(r.closedPnl),
    openFee: num(r.openFee),
    closeFee: num(r.closeFee),
    leverage: num(r.leverage),
    orderType: r.orderType,
    execType: r.execType,
    time: num(r.updatedTime) || num(r.createdTime),
  };
}

function aggregate(t) {
  t.fills.sort((a, b) => a.time - b.time);
  const qty = t.fills.reduce((s, f) => s + f.qty, 0);
  t.qty = +qty.toFixed(10);
  t.pnl = +t.fills.reduce((s, f) => s + f.pnl, 0).toFixed(8);
  t.entryPrice = qty ? t.fills.reduce((s, f) => s + f.entryPrice * f.qty, 0) / qty : 0;
  t.exitPrice = qty ? t.fills.reduce((s, f) => s + f.exitPrice * f.qty, 0) / qty : 0;
  t.entryValue = t.fills.reduce((s, f) => s + (f.entryValue || f.entryPrice * f.qty), 0);
  t.closedAt = t.fills[t.fills.length - 1].time;
  t.leverage = t.fills[t.fills.length - 1].leverage || t.leverage;
  const ff = t.fills.reduce((s, f) => s + f.openFee + f.closeFee, 0);
  if (ff) t.fees = +ff.toFixed(8);
  if (t.fills.some((f) => f.execType === 'BustTrade')) t.liquidated = true;
}

function emptyJournal() {
  return { notes: '', setup: '', tags: [], mistakes: [], emotions: [], rating: 0, stopLoss: null, takeProfit: null, risk: null, screenshots: [], timeframe: '', followedPlan: null };
}

function applyDraft(trade, draft) {
  const fields = ['notes', 'setup', 'rating', 'stopLoss', 'takeProfit', 'risk', 'timeframe', 'followedPlan'];
  for (const f of fields) {
    if (draft[f] !== undefined && draft[f] !== null && draft[f] !== '' && draft[f] !== 0) trade[f] = draft[f];
  }
  for (const f of ['tags', 'mistakes', 'emotions']) {
    if (draft[f]?.length) trade[f] = [...new Set([...(trade[f] || []), ...draft[f]])];
  }
  const ids = new Set((trade.screenshots || []).map((s) => s.id));
  trade.screenshots = [...(trade.screenshots || []), ...(draft.screenshots || []).filter((s) => !ids.has(s.id))];
  if (draft.autoStopLoss && !trade.stopLoss) trade.stopLoss = draft.autoStopLoss;
  if (draft.autoTakeProfit && !trade.takeProfit) trade.takeProfit = draft.autoTakeProfit;
  if (draft.maxUpnl !== undefined) trade.livePeak = draft.maxUpnl;
  if (draft.minUpnl !== undefined) trade.liveTrough = draft.minUpnl;
  if (!trade.openedAt && draft.openedAt) trade.openedAt = draft.openedAt;
  trade.draftApplied = true;
}

function importClosedPnl(category, records, execIdx, openKeys) {
  const s = db.state;
  const known = new Set();
  for (const t of s.trades) for (const f of t.fills || []) known.add(f.orderId + ':' + f.time);
  for (const k of s.meta.deleted || []) known.add(k);
  const fresh = records.map(recordToFill).filter((f) => !known.has(f.orderId + ':' + f.time));
  const recBySymbol = new Map(records.map((r) => [r.orderId, r]));
  fresh.sort((a, b) => a.time - b.time);
  let created = 0;
  const touched = new Set();

  for (const fill of fresh) {
    const r = recBySymbol.get(fill.orderId);
    const symbol = r.symbol;
    const side = posSide(r.side);
    const info = findOpenInfo(execIdx, category, symbol, side, fill.time);

    let target = null;
    if (s.settings.mergePartials) {
      const candidates = s.trades
        .filter((t) => t.source === 'bybit' && t.category === category && t.symbol === symbol && t.side === side && t.closedAt <= fill.time + 1000)
        .sort((a, b) => b.closedAt - a.closedAt);
      const c = candidates[0];
      if (c) {
        if (info?.openedAt && c.openedAt) {
          if (Math.abs(c.openedAt - info.openedAt) < 2000) target = c;
        } else {
          const samePrice = Math.abs(c.fills[0].entryPrice - fill.entryPrice) <= Math.abs(fill.entryPrice) * 1e-7;
          if (samePrice && fill.time - c.closedAt < 3 * DAY) target = c;
        }
      }
    }

    if (target) {
      target.fills.push(fill);
      aggregate(target);
      if (info) { target.fees = +info.fees.toFixed(8); target.funding = +info.funding.toFixed(8); }
      target.updatedAt = Date.now();
      touched.add(target.id);
    } else {
      const t = {
        id: db.uid('t_'), source: 'bybit', category, symbol, side, status: 'closed',
        fills: [fill], openedAt: info?.openedAt || null, fees: info ? +info.fees.toFixed(8) : 0,
        funding: info ? +info.funding.toFixed(8) : 0, ...emptyJournal(),
        createdAt: Date.now(), updatedAt: Date.now(),
      };
      aggregate(t);
      s.trades.push(t);
      created++;
      touched.add(t.id);
    }
  }

  // przypnij szkice (notatki z otwartej pozycji) do świeżo zamkniętych trejdów
  for (const id of touched) {
    const t = s.trades.find((x) => x.id === id);
    const key = draftKey(t.category, t.symbol, t.side);
    const d = s.drafts[key];
    if (d && (!d.openedAt || d.openedAt <= t.closedAt + 60000)) {
      applyDraft(t, d);
      d.linkedTradeId = t.id;
      if (!openKeys.has(key)) delete s.drafts[key];
    }
  }
  return { created, touched: touched.size };
}

async function runSync({ full = false } = {}) {
  if (status.running) return status;
  const s = db.state;
  const client = new BybitClient(s.settings);
  if (!client.hasKeys) throw new Error('Brak kluczy API – uzupełnij je w Ustawieniach.');
  setStatus({ running: true, progress: 0, step: 'Łączenie z Bybit…', lastError: null, imported: 0 });
  try {
    await client.syncTime();
    const now = Date.now();
    const histStart = now - Math.min(730, s.settings.historyDays || 730) * DAY + DAY;
    s.meta.lastSyncEnd = s.meta.lastSyncEnd || {};
    const cats = s.settings.categories?.length ? s.settings.categories : ['linear'];
    let totalCreated = 0;
    const live = require('./live');
    const openKeys = new Set(live.getPositions().map((p) => draftKey(p.category, p.symbol, p.side)));

    for (let ci = 0; ci < cats.length; ci++) {
      const cat = cats[ci];
      const last = s.meta.lastSyncEnd[cat];
      const start = full || !last ? histStart : Math.max(histStart, last - 2 * DAY);
      const execStart = full || !last ? histStart : Math.max(histStart, last - 14 * DAY);
      const base = ci / cats.length;
      const span = 1 / cats.length;

      setStatus({ step: `Egzekucje (${cat})…` });
      const execs = await client.executions(cat, execStart, now, (p) => setStatus({ progress: base + span * 0.5 * p }));
      storeExecutions(cat, execs);

      setStatus({ step: `Zamknięte pozycje (${cat})…` });
      const closed = await client.closedPnl(cat, start, now, (p) => setStatus({ progress: base + span * (0.5 + 0.5 * p) }));
      const idx = buildExecIndex();
      const { created } = importClosedPnl(cat, closed, idx, openKeys);
      totalCreated += created;
      s.meta.lastSyncEnd[cat] = now;
    }
    s.meta.lastSync = Date.now();
    db.save();
    setStatus({ running: false, progress: 1, step: 'Gotowe', lastRun: Date.now(), imported: totalCreated });
    if (totalCreated) bus.emit('push', { type: 'trades', data: { created: totalCreated } });
    return status;
  } catch (e) {
    setStatus({ running: false, step: 'Błąd', lastError: e.message, lastRun: Date.now() });
    throw e;
  }
}

// Przelicza czas otwarcia/fee dla trejdów, którym brakuje danych (po dociągnięciu egzekucji).
function recomputeOpenTimes() {
  const idx = buildExecIndex();
  let n = 0;
  for (const t of db.state.trades) {
    if (t.source !== 'bybit') continue;
    const info = findOpenInfo(idx, t.category, t.symbol, t.side, t.fills[0].time);
    if (info) { t.openedAt = info.openedAt; t.fees = +info.fees.toFixed(8); t.funding = +info.funding.toFixed(8); n++; }
  }
  db.save();
  return n;
}

let timer = null;
function schedule() {
  clearInterval(timer);
  const m = Number(db.state.settings.autoSyncMinutes);
  if (!m || m <= 0) return;
  timer = setInterval(() => {
    if (!db.state.settings.apiKey) return;
    runSync().catch(() => {});
  }, m * 60 * 1000);
}

module.exports = { runSync, status, schedule, emptyJournal, recomputeOpenTimes, draftKey, aggregate };
