// Śledzenie na żywo: prywatny WebSocket Bybit (pozycje, egzekucje, portfel) + publiczne tickery.
const WebSocket = require('ws');
const db = require('./db');
const bus = require('./bus');
const { BybitClient } = require('./bybit');

const positions = new Map(); // key -> position
let wallet = null;
const conn = { private: 'off', public: 'off', error: null, lastMessage: null };
let priv = null;
const pubs = {}; // category -> ws
const pubSubs = {}; // category -> Set(symbol)
let restTimer = null, pingTimer = null, reconnectTimer = null, pushTimer = null;
let client = null;
let stopped = true;
let backoff = 1000;

const num = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v));
const draftKey = (category, symbol, side) => `${category}:${symbol}:${side}`;

function push(type, data) { bus.emit('push', { type, data }); }
function pushPositionsSoon() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; push('positions', getPositions()); }, 700);
}
function setConn(patch) { Object.assign(conn, patch); push('conn', conn); }

function normalize(p, category) {
  const size = num(p.size);
  const side = p.side === 'Buy' ? 'Long' : p.side === 'Sell' ? 'Short' : '';
  return {
    key: draftKey(category, p.symbol, side),
    category, symbol: p.symbol, side, size,
    positionIdx: p.positionIdx,
    entryPrice: num(p.avgPrice || p.entryPrice),
    markPrice: num(p.markPrice),
    liqPrice: num(p.liqPrice),
    leverage: num(p.leverage),
    positionValue: num(p.positionValue),
    unrealisedPnl: num(p.unrealisedPnl),
    curRealisedPnl: num(p.curRealisedPnl),
    takeProfit: num(p.takeProfit),
    stopLoss: num(p.stopLoss),
    trailingStop: num(p.trailingStop),
    positionIM: num(p.positionIM || p.positionMargin),
    updatedTime: num(p.updatedTime),
  };
}

function ensureDraft(pos) {
  const s = db.state;
  let d = s.drafts[pos.key];
  if (!d) {
    d = s.drafts[pos.key] = {
      key: pos.key, category: pos.category, symbol: pos.symbol, side: pos.side,
      openedAt: Date.now(), notes: '', setup: '', tags: [], mistakes: [], emotions: [], rating: 0,
      stopLoss: null, takeProfit: null, risk: null, screenshots: [], timeframe: '',
    };
  }
  let changed = false;
  if (pos.stopLoss && d.autoStopLoss !== pos.stopLoss) { d.autoStopLoss = pos.stopLoss; changed = true; }
  if (pos.takeProfit && d.autoTakeProfit !== pos.takeProfit) { d.autoTakeProfit = pos.takeProfit; changed = true; }
  // pierwszy SL ustawiony na pozycji = ryzyko początkowe (do liczenia R)
  if (pos.stopLoss && !d.initialStopLoss) {
    d.initialStopLoss = pos.stopLoss;
    d.initialRisk = Math.abs(pos.entryPrice - pos.stopLoss) * pos.size;
    changed = true;
  }
  if (d.maxUpnl === undefined || pos.unrealisedPnl > d.maxUpnl) { d.maxUpnl = pos.unrealisedPnl; changed = true; }
  if (d.minUpnl === undefined || pos.unrealisedPnl < d.minUpnl) { d.minUpnl = pos.unrealisedPnl; changed = true; }
  d.lastEntry = pos.entryPrice; d.lastSize = Math.max(d.lastSize || 0, pos.size);
  if (changed) db.save();
}

function upsert(pos) {
  if (!pos.side || pos.size === 0) return;
  const prev = positions.get(pos.key);
  if (prev && pos.markPrice === 0) pos.markPrice = prev.markPrice;
  positions.set(pos.key, pos);
  ensureDraft(pos);
  subscribeTicker(pos.category, pos.symbol);
}

function onClosed(pos) {
  positions.delete(pos.key);
  push('positionClosed', pos);
  // closed-pnl pojawia się w API z lekkim opóźnieniem – kilka prób synchronizacji
  const sync = require('./sync');
  for (const delay of [3000, 15000, 60000]) setTimeout(() => sync.runSync().catch(() => {}), delay);
}

function handlePositionUpdate(list) {
  for (const raw of list) {
    const category = raw.category || 'linear';
    const pos = normalize(raw, category);
    if (pos.size === 0) {
      // pozycja zamknięta – odnajdź po symbolu (side jest pusty przy size 0)
      for (const [k, p] of positions) if (p.category === category && p.symbol === raw.symbol && (raw.positionIdx === undefined || p.positionIdx === raw.positionIdx)) onClosed(p);
    } else {
      // flip kierunku: usuń stary klucz
      for (const [k, p] of positions) if (p.category === category && p.symbol === pos.symbol && p.positionIdx === pos.positionIdx && k !== pos.key) onClosed(p);
      upsert(pos);
    }
  }
  pushPositionsSoon();
}

async function restRefresh() {
  if (!client?.hasKeys) return;
  const cats = db.state.settings.categories?.length ? db.state.settings.categories : ['linear'];
  try {
    const seen = new Set();
    for (const cat of cats) {
      const list = await client.positions(cat);
      for (const raw of list) {
        const pos = normalize(raw, cat);
        if (pos.size > 0) { upsert(pos); seen.add(pos.key); }
      }
    }
    for (const [k, p] of positions) if (!seen.has(k)) onClosed(p);
    pushPositionsSoon();
    const w = await client.wallet();
    if (w) { wallet = normWallet(w); push('wallet', wallet); }
    if (conn.private !== 'live') setConn({ error: null });
  } catch (e) {
    setConn({ error: e.message });
  }
}

function normWallet(w) {
  const usdt = (w.coin || []).find((c) => c.coin === 'USDT');
  return {
    accountType: w.accountType,
    totalEquity: num(w.totalEquity) || num(usdt?.equity),
    walletBalance: num(w.totalWalletBalance) || num(usdt?.walletBalance),
    availableBalance: num(w.totalAvailableBalance) || num(usdt?.availableToWithdraw),
    unrealisedPnl: num(w.totalPerpUPL) || num(usdt?.unrealisedPnl),
    marginBalance: num(w.totalMarginBalance),
    initialMargin: num(w.totalInitialMargin),
    coins: (w.coin || []).filter((c) => num(c.equity) !== 0).map((c) => ({ coin: c.coin, equity: num(c.equity), usdValue: num(c.usdValue), upl: num(c.unrealisedPnl) })),
    updatedAt: Date.now(),
  };
}

function connectPrivate() {
  if (stopped || !client?.hasKeys) return;
  setConn({ private: 'connecting' });
  const ws = new WebSocket(client.ep.wsPrivate);
  priv = ws;
  ws.on('open', () => {
    ws.send(JSON.stringify(client.wsAuthPayload()));
  });
  ws.on('message', (buf) => {
    let m; try { m = JSON.parse(buf.toString()); } catch { return; }
    conn.lastMessage = Date.now();
    if (m.op === 'auth') {
      if (m.success) {
        backoff = 1000;
        setConn({ private: 'live', error: null });
        ws.send(JSON.stringify({ op: 'subscribe', args: ['position', 'execution', 'wallet'] }));
      } else {
        setConn({ private: 'error', error: 'WebSocket auth: ' + (m.ret_msg || 'odrzucono') });
        ws.close();
      }
      return;
    }
    if (m.topic === 'position') handlePositionUpdate(m.data || []);
    else if (m.topic === 'wallet' && m.data?.[0]) { wallet = normWallet(m.data[0]); push('wallet', wallet); }
    else if (m.topic === 'execution') {
      push('execution', (m.data || []).map((e) => ({ symbol: e.symbol, side: e.side, qty: num(e.execQty), price: num(e.execPrice), type: e.execType, time: num(e.execTime), closedSize: num(e.closedSize) })));
    }
  });
  ws.on('close', () => {
    if (priv === ws) priv = null;
    if (stopped) return setConn({ private: 'off' });
    setConn({ private: 'reconnecting' });
    reconnectTimer = setTimeout(connectPrivate, backoff);
    backoff = Math.min(backoff * 2, 30000);
  });
  ws.on('error', (e) => setConn({ error: 'WebSocket: ' + e.message }));
}

function connectPublic(category) {
  if (stopped) return;
  const ws = new WebSocket(`${client.ep.wsPublic}/${category}`);
  pubs[category] = ws;
  ws.on('open', () => {
    setConn({ public: 'live' });
    const syms = [...(pubSubs[category] || [])];
    if (syms.length) ws.send(JSON.stringify({ op: 'subscribe', args: syms.map((s) => `tickers.${s}`) }));
  });
  ws.on('message', (buf) => {
    let m; try { m = JSON.parse(buf.toString()); } catch { return; }
    if (!m.topic?.startsWith('tickers.') || !m.data) return;
    const sym = m.data.symbol;
    const mark = num(m.data.markPrice);
    if (!mark) return;
    for (const p of positions.values()) {
      if (p.symbol !== sym || p.category !== category) continue;
      p.markPrice = mark;
      const dir = p.side === 'Long' ? 1 : -1;
      if (category === 'inverse') p.unrealisedPnl = dir * p.size * (1 / p.entryPrice - 1 / mark);
      else p.unrealisedPnl = dir * (mark - p.entryPrice) * p.size;
      p.positionValue = category === 'inverse' ? p.size / mark : p.size * mark;
      ensureDraft(p);
    }
    pushPositionsSoon();
  });
  ws.on('close', () => {
    if (pubs[category] === ws) delete pubs[category];
    if (!stopped) setTimeout(() => connectPublic(category), 3000);
  });
  ws.on('error', () => {});
}

function subscribeTicker(category, symbol) {
  pubSubs[category] = pubSubs[category] || new Set();
  if (pubSubs[category].has(symbol)) return;
  pubSubs[category].add(symbol);
  const ws = pubs[category];
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'subscribe', args: [`tickers.${symbol}`] }));
  else if (!ws) connectPublic(category);
}

function start() {
  stop();
  const s = db.state.settings;
  client = new BybitClient(s);
  if (!s.liveTracking || !client.hasKeys) { setConn({ private: 'off', public: 'off', error: client.hasKeys ? null : 'Brak kluczy API' }); return; }
  stopped = false;
  client.syncTime().then(() => { connectPrivate(); restRefresh(); });
  restTimer = setInterval(restRefresh, 30000);
  pingTimer = setInterval(() => {
    const msg = JSON.stringify({ op: 'ping' });
    if (priv?.readyState === WebSocket.OPEN) priv.send(msg);
    for (const ws of Object.values(pubs)) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
  }, 20000);
}

function stop() {
  stopped = true;
  clearInterval(restTimer); clearInterval(pingTimer); clearTimeout(reconnectTimer);
  if (priv) { try { priv.terminate(); } catch {} priv = null; }
  for (const k of Object.keys(pubs)) { try { pubs[k].terminate(); } catch {} delete pubs[k]; }
  for (const k of Object.keys(pubSubs)) delete pubSubs[k];
  positions.clear();
}

function getPositions() { return [...positions.values()]; }
function getWallet() { return wallet; }

module.exports = { start, stop, getPositions, getWallet, conn, refresh: restRefresh };
