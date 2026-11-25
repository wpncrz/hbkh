// Serwer dziennika tradingowego.
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const db = require('./db');
const bus = require('./bus');
const sync = require('./sync');
const live = require('./live');
const { BybitClient } = require('./bybit');

const PORT = Number(process.env.PORT || 3777);
const HOST = process.env.HOST || '127.0.0.1';

const app = express();
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/uploads', express.static(db.UPLOADS_DIR, { maxAge: '30d' }));
app.get('/vendor/lightweight-charts.js', (req, res) =>
  res.sendFile(path.join(path.dirname(require.resolve('lightweight-charts/package.json')), 'dist', 'lightweight-charts.standalone.production.js')));

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));

// ---------- ustawienia ----------
function publicSettings() {
  const s = { ...db.state.settings };
  s.hasKeys = Boolean(s.apiKey && s.apiSecret);
  s.apiKeyMasked = s.apiKey ? s.apiKey.slice(0, 4) + '•••' + s.apiKey.slice(-3) : '';
  delete s.apiSecret;
  delete s.apiKey;
  return s;
}
app.get('/api/settings', (req, res) => res.json(publicSettings()));
app.put('/api/settings', wrap(async (req, res) => {
  const body = req.body || {};
  const s = db.state.settings;
  const keysChanged = ('apiKey' in body && body.apiKey) || ('apiSecret' in body && body.apiSecret) || ('network' in body && body.network !== s.network);
  for (const [k, v] of Object.entries(body)) {
    if (!(k in db.DEFAULT_SETTINGS)) continue;
    if ((k === 'apiKey' || k === 'apiSecret') && !v) continue;
    s[k] = typeof v === 'string' ? v.trim() : v;
  }
  if (body.clearKeys) { s.apiKey = ''; s.apiSecret = ''; }
  db.save();
  sync.schedule();
  if (keysChanged || body.clearKeys || 'liveTracking' in body || 'categories' in body) live.start();
  res.json(publicSettings());
}));

app.post('/api/bybit/test', wrap(async (req, res) => {
  const c = new BybitClient(db.state.settings);
  await c.syncTime();
  const info = await c.apiKeyInfo();
  let walletInfo = null;
  try { walletInfo = await c.wallet(); } catch {}
  res.json({
    ok: true,
    readOnly: info.readOnly === 1,
    permissions: info.permissions,
    expiredAt: info.expiredAt,
    ips: info.ips,
    uid: info.userID,
    equity: walletInfo ? Number(walletInfo.totalEquity) : null,
  });
}));

// ---------- synchronizacja ----------
app.post('/api/sync', wrap(async (req, res) => {
  const full = Boolean(req.body?.full);
  if (sync.status.running) return res.json(sync.status);
  sync.runSync({ full }).catch(() => {});
  res.json(sync.status);
}));
app.get('/api/sync', (req, res) => res.json({ ...sync.status, lastSync: db.state.meta.lastSync }));
app.post('/api/recompute', (req, res) => res.json({ updated: sync.recomputeOpenTimes() }));

// ---------- trejdy ----------
app.get('/api/trades', (req, res) => res.json(db.state.trades));
app.get('/api/trades/:id', (req, res) => {
  const t = db.state.trades.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Nie znaleziono' });
  res.json(t);
});

const EDITABLE = ['notes', 'setup', 'tags', 'mistakes', 'emotions', 'rating', 'stopLoss', 'takeProfit', 'risk', 'timeframe', 'followedPlan', 'mfe', 'mae', 'favorite', 'lesson', 'exitReason', 'confidence'];
const MANUAL = ['symbol', 'side', 'qty', 'entryPrice', 'exitPrice', 'pnl', 'fees', 'funding', 'leverage', 'openedAt', 'closedAt', 'category', 'status', 'exchange'];

app.post('/api/trades', wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.symbol) throw new Error('Podaj symbol');
  const t = { id: db.uid('t_'), source: 'manual', status: 'closed', category: 'linear', fills: [], ...sync.emptyJournal(), createdAt: Date.now(), updatedAt: Date.now() };
  for (const k of [...EDITABLE, ...MANUAL]) if (k in b) t[k] = b[k];
  t.symbol = String(t.symbol).toUpperCase().trim();
  if (!b.pnl && b.entryPrice && b.exitPrice && b.qty) {
    const dir = t.side === 'Short' ? -1 : 1;
    t.pnl = +(dir * (b.exitPrice - b.entryPrice) * b.qty - (b.fees || 0)).toFixed(8);
  }
  t.closedAt = t.closedAt || Date.now();
  db.state.trades.push(t);
  db.save();
  bus.emit('push', { type: 'trades', data: { created: 1 } });
  res.json(t);
}));

app.put('/api/trades/:id', wrap(async (req, res) => {
  const t = db.state.trades.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Nie znaleziono' });
  const allowed = t.source === 'manual' ? [...EDITABLE, ...MANUAL] : [...EDITABLE, 'openedAt'];
  for (const k of allowed) if (k in req.body) t[k] = req.body[k];
  t.updatedAt = Date.now();
  db.save();
  res.json(t);
}));

app.delete('/api/trades/:id', (req, res) => {
  const i = db.state.trades.findIndex((x) => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Nie znaleziono' });
  const [t] = db.state.trades.splice(i, 1);
  // zapamiętaj usunięte fill-e, żeby sync ich nie przywrócił
  if (t.source === 'bybit') {
    db.state.meta.deleted = db.state.meta.deleted || [];
    for (const f of t.fills) db.state.meta.deleted.push(f.orderId + ':' + f.time);
  }
  for (const s of t.screenshots || []) removeFile(s);
  db.save();
  res.json({ ok: true });
});

// ---------- szkice dla otwartych pozycji ----------
app.get('/api/live', (req, res) => res.json({ positions: live.getPositions(), wallet: live.getWallet(), drafts: db.state.drafts, conn: live.conn }));
app.post('/api/live/refresh', wrap(async (req, res) => { await live.refresh(); res.json({ positions: live.getPositions(), wallet: live.getWallet() }); }));
app.put('/api/drafts/:key', wrap(async (req, res) => {
  const key = req.params.key;
  const d = db.state.drafts[key] || (db.state.drafts[key] = { key, openedAt: Date.now(), screenshots: [], tags: [], mistakes: [], emotions: [] });
  for (const k of EDITABLE) if (k in req.body) d[k] = req.body[k];
  db.save();
  res.json(d);
}));

// ---------- zrzuty ekranu ----------
const storage = multer.diskStorage({
  destination: db.UPLOADS_DIR,
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname || '') || '.png').toLowerCase().replace(/[^.a-z0-9]/g, '');
    cb(null, `${Date.now()}_${db.uid()}${ext || '.png'}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});

function target(type, id) {
  if (type === 'trade') return db.state.trades.find((x) => x.id === id);
  if (type === 'draft') return db.state.drafts[id];
  return null;
}
function removeFile(s) {
  if (!s.file) return;
  const other = db.state.trades.some((t) => (t.screenshots || []).some((x) => x.id === s.id)) ||
    Object.values(db.state.drafts).some((d) => (d.screenshots || []).some((x) => x.id === s.id));
  if (!other) fs.unlink(path.join(db.UPLOADS_DIR, s.file), () => {});
}

app.post('/api/:type(trade|draft)/:id/screenshots', upload.array('files', 20), (req, res) => {
  const t = target(req.params.type, req.params.id);
  if (!t) return res.status(404).json({ error: 'Nie znaleziono' });
  t.screenshots = t.screenshots || [];
  const kind = req.body.kind || 'chart';
  for (const f of req.files || []) {
    t.screenshots.push({ id: db.uid('s_'), file: f.filename, url: '/uploads/' + f.filename, caption: req.body.caption || '', kind, addedAt: Date.now() });
  }
  db.save();
  res.json(t.screenshots);
});

// TradingView snapshot (https://www.tradingview.com/x/AbCd1234/) lub dowolny URL obrazka -> pobierz lokalnie
function resolveImageUrl(u) {
  const m = u.match(/tradingview\.com\/x\/([A-Za-z0-9]+)/);
  if (m) return `https://s3.tradingview.com/snapshots/${m[1][0].toLowerCase()}/${m[1]}.png`;
  return u;
}
app.post('/api/:type(trade|draft)/:id/screenshot-url', wrap(async (req, res) => {
  const t = target(req.params.type, req.params.id);
  if (!t) return res.status(404).json({ error: 'Nie znaleziono' });
  const src = String(req.body.url || '').trim();
  if (!/^https?:\/\//.test(src)) throw new Error('Nieprawidłowy link');
  const imgUrl = resolveImageUrl(src);
  const r = await fetch(imgUrl, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Nie udało się pobrać obrazka (HTTP ${r.status})`);
  const type = r.headers.get('content-type') || '';
  if (!type.startsWith('image/')) throw new Error('Link nie prowadzi do obrazka');
  const ext = '.' + (type.split('/')[1] || 'png').replace(/[^a-z0-9]/g, '').replace('jpeg', 'jpg');
  const name = `${Date.now()}_${db.uid()}${ext}`;
  fs.writeFileSync(path.join(db.UPLOADS_DIR, name), Buffer.from(await r.arrayBuffer()));
  t.screenshots = t.screenshots || [];
  t.screenshots.push({ id: db.uid('s_'), file: name, url: '/uploads/' + name, source: src, caption: req.body.caption || '', kind: 'chart', addedAt: Date.now() });
  db.save();
  res.json(t.screenshots);
}));

app.put('/api/:type(trade|draft)/:id/screenshots/:sid', (req, res) => {
  const t = target(req.params.type, req.params.id);
  const s = t?.screenshots?.find((x) => x.id === req.params.sid);
  if (!s) return res.status(404).json({ error: 'Nie znaleziono' });
  if ('caption' in req.body) s.caption = req.body.caption;
  db.save();
  res.json(t.screenshots);
});
app.delete('/api/:type(trade|draft)/:id/screenshots/:sid', (req, res) => {
  const t = target(req.params.type, req.params.id);
  if (!t) return res.status(404).json({ error: 'Nie znaleziono' });
  const i = (t.screenshots || []).findIndex((x) => x.id === req.params.sid);
  if (i >= 0) { const [s] = t.screenshots.splice(i, 1); removeFile(s); }
  db.save();
  res.json(t.screenshots);
});

// ---------- dane rynkowe (świece do wykresu trejdu) ----------
const klineCache = new Map();
app.get('/api/kline', wrap(async (req, res) => {
  const { category = 'linear', symbol, interval = '15', start, end } = req.query;
  const key = [category, symbol, interval, start, end].join('|');
  const hit = klineCache.get(key);
  if (hit && Date.now() - hit.t < 60000) return res.json(hit.data);
  const c = new BybitClient({ ...db.state.settings, network: db.state.settings.network === 'demo' ? 'mainnet' : db.state.settings.network });
  const r = await c.kline(category, symbol, interval, start, end);
  const data = (r.list || []).map((k) => ({ time: Math.floor(Number(k[0]) / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] })).reverse();
  klineCache.set(key, { t: Date.now(), data });
  if (klineCache.size > 300) klineCache.delete(klineCache.keys().next().value);
  res.json(data);
}));

// ---------- eksport / backup ----------
app.get('/api/export.csv', (req, res) => {
  const cols = ['symbol', 'side', 'category', 'source', 'openedAt', 'closedAt', 'qty', 'entryPrice', 'exitPrice', 'pnl', 'fees', 'funding', 'leverage', 'stopLoss', 'takeProfit', 'risk', 'setup', 'tags', 'mistakes', 'emotions', 'rating', 'notes'];
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    if (Array.isArray(v)) v = v.join('|');
    v = String(v);
    return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  const rows = db.state.trades.slice().sort((a, b) => a.closedAt - b.closedAt).map((t) =>
    cols.map((c) => (c.endsWith('At') && t[c] ? new Date(t[c]).toISOString() : esc(t[c]))).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="dziennik-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + cols.join(',') + '\n' + rows.join('\n'));
});
app.get('/api/backup', (req, res) => {
  const { apiKey, apiSecret, ...settings } = db.state.settings;
  res.setHeader('Content-Disposition', `attachment; filename="dziennik-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ version: 1, exportedAt: Date.now(), trades: db.state.trades, drafts: db.state.drafts, settings });
});
app.post('/api/restore', wrap(async (req, res) => {
  const b = req.body;
  if (!b || !Array.isArray(b.trades)) throw new Error('Nieprawidłowy plik backupu');
  const ids = new Set(db.state.trades.map((t) => t.id));
  let added = 0;
  for (const t of b.trades) if (!ids.has(t.id)) { db.state.trades.push(t); added++; }
  if (b.settings) for (const k of ['setups', 'mistakes', 'emotions', 'startBalance']) if (b.settings[k]) db.state.settings[k] = b.settings[k];
  db.save();
  res.json({ added });
}));

// ---------- strumień zdarzeń na żywo (SSE) ----------
const clients = new Set();
app.get('/api/stream', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write(`data: ${JSON.stringify({ type: 'hello', data: { positions: live.getPositions(), wallet: live.getWallet(), conn: live.conn, sync: sync.status } })}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});
bus.on('push', (msg) => {
  const line = `data: ${JSON.stringify(msg)}\n\n`;
  for (const c of clients) c.write(line);
});
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 25000);

app.listen(PORT, HOST, () => {
  console.log(`\n  📒  Dziennik tradingowy działa:  http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}\n`);
  sync.schedule();
  live.start();
  if (db.state.settings.apiKey) setTimeout(() => sync.runSync().catch((e) => console.log('Sync:', e.message)), 2000);
});

process.on('SIGINT', () => { db.flush(); process.exit(0); });
process.on('SIGTERM', () => { db.flush(); process.exit(0); });
