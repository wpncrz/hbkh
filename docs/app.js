/* Trading Journal – frontend (vanilla JS) */
'use strict';

// ====================== utils ======================
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LC = window.LightweightCharts;
const DAY = 864e5;
const store = {
  get(k, d) { try { const v = localStorage.getItem('tj_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tj_' + k, JSON.stringify(v)); } catch {} },
};

function fmtMoney(v, sign = true, dec = 2) {
  if (v === null || v === undefined || isNaN(v)) return '—';
  const a = Math.abs(v).toLocaleString('pl-PL', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return (v < 0 ? '−' : sign && v > 0 ? '+' : '') + a;
}
function fmtPrice(p) {
  if (!p && p !== 0) return '—';
  const a = Math.abs(p);
  const d = a >= 1000 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8;
  return Number(p).toLocaleString('pl-PL', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
}
const fmtQty = (q) => (q === null || q === undefined ? '—' : Number(q).toLocaleString('pl-PL', { maximumFractionDigits: 8 }));
const fmtPct = (v, dec = 1) => (v === null || v === undefined || !isFinite(v) ? '—' : v.toLocaleString('pl-PL', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + '%');
const fmtNum = (v, dec = 2) => (v === null || v === undefined || !isFinite(v) ? '—' : v.toLocaleString('pl-PL', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
const cls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
function fmtDate(ms, withTime = true) {
  if (!ms) return '—';
  const d = new Date(ms);
  return d.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit', year: '2-digit' }) + (withTime ? ' ' + d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) : '');
}
function fmtDur(ms) {
  if (!ms || ms < 0) return '—';
  const m = Math.round(ms / 60000);
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ' + (m % 60) + 'm';
  const d = Math.floor(h / 24);
  return d + 'd ' + (h % 24) + 'h';
}
function ago(ms) {
  if (!ms) return 'nigdy';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'przed chwilą';
  if (s < 3600) return Math.floor(s / 60) + ' min temu';
  if (s < 86400) return Math.floor(s / 3600) + ' h temu';
  return fmtDate(ms);
}
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const localSec = (ms) => Math.floor(ms / 1000) - new Date(ms).getTimezoneOffset() * 60;
const toLocalInput = (ms) => { if (!ms) return ''; const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
const fromLocalInput = (v) => (v ? new Date(v).getTime() : null);
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

async function api(path, opts = {}) {
  const r = await Backend.route(opts.method || 'GET', path, opts.body ?? {});
  return r === undefined ? r : JSON.parse(JSON.stringify(r));
}

function toast(title, body = '', kind = '', ms = 4500, action) {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.innerHTML = `<div class="t">${esc(title)}</div>${body ? `<div class="muted">${esc(body)}</div>` : ''}`;
  if (action) {
    const b = document.createElement('button');
    b.className = 'btn sm'; b.style.marginTop = '8px'; b.textContent = action.label;
    b.onclick = () => { action.fn(); el.remove(); };
    el.appendChild(b);
  }
  el.style.setProperty('--t', ms + 'ms');
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, ms);
}

const ICON = {
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16v12H8l-4 4z"/></svg>',
  img: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-5-5-9 8"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3 7 7 .6-5.3 4.7 1.6 7.2L12 17.8 5.7 21.5l1.6-7.2L2 9.6 9 9z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2L3 14h8l-1 8 10-12h-8z"/></svg>',
};

// ====================== state ======================
const S = {
  trades: [],
  settings: {},
  account: store.get('account', 'main'),
  allTrades: [], allPositions: [], allOrders: [], wallets: {}, conns: {},
  positions: [],
  orders: [],
  wallet: null,
  drafts: {},
  conn: {},
  sync: {},
  period: store.get('period', '30d'),
  filters: store.get('filters', { q: '', side: '', result: '', setup: '', tag: '', source: '', from: '', to: '', sort: 'closedAt', dir: -1 }),
};

// ---------- konta ----------
const accId = (x) => x?.accountId || 'main';
const accMatch = (x) => accId(x) === S.account;
const curAcc = () => (S.settings.accounts || []).find((a) => a.id === S.account);
function applyAccount() {
  const accs = S.settings.accounts || [];
  if (accs.length && !accs.some((a) => a.id === S.account)) S.account = accs[0].id;
  S.trades = S.allTrades.filter(accMatch);
  S.positions = S.allPositions.filter(accMatch);
  S.orders = S.allOrders.filter(accMatch);
  S.wallet = S.wallets[S.account] || null;
  S.conn = S.conns[S.account] || {};
}
function switchAccount(id) {
  S.account = id; store.set('account', id);
  applyAccount();
  liveBuilt = '';
  route(); updateTopbar();
}

const riskOf = (t) => {
  if (t.risk) return Math.abs(Number(t.risk));
  if (t.stopLoss && t.entryPrice && t.qty) {
    if (t.category === 'inverse') return Math.abs(t.qty * (1 / t.stopLoss - 1 / t.entryPrice));
    return Math.abs(t.entryPrice - t.stopLoss) * t.qty;
  }
  return null;
};
const rOf = (t) => { const r = riskOf(t); return r ? t.pnl / r : null; };
const net = (t) => Number(t.pnl) || 0;

function inPeriod(t, period = S.period) {
  const now = Date.now();
  const c = t.closedAt;
  switch (period) {
    case 'today': return dayKey(c) === dayKey(now);
    case '7d': return c >= now - 7 * DAY;
    case '30d': return c >= now - 30 * DAY;
    case '90d': return c >= now - 90 * DAY;
    case 'ytd': return c >= new Date(new Date().getFullYear(), 0, 1).getTime();
    default: return true;
  }
}

function calcStats(trades) {
  const list = trades.slice().sort((a, b) => a.closedAt - b.closedAt);
  const n = list.length;
  const wins = list.filter((t) => net(t) > 0), losses = list.filter((t) => net(t) < 0);
  const grossWin = wins.reduce((s, t) => s + net(t), 0);
  const grossLoss = losses.reduce((s, t) => s + net(t), 0);
  const total = grossWin + grossLoss;
  let eq = 0, peak = 0, maxDD = 0, cw = 0, cl = 0, maxW = 0, maxL = 0;
  for (const t of list) {
    eq += net(t); peak = Math.max(peak, eq); maxDD = Math.min(maxDD, eq - peak);
    if (net(t) > 0) { cw++; cl = 0; } else if (net(t) < 0) { cl++; cw = 0; }
    maxW = Math.max(maxW, cw); maxL = Math.max(maxL, cl);
  }
  const rs = list.map(rOf).filter((r) => r !== null && isFinite(r));
  const holds = list.filter((t) => t.openedAt).map((t) => t.closedAt - t.openedAt);
  const fees = list.reduce((s, t) => s + (Number(t.fees) || 0), 0);
  const funding = list.reduce((s, t) => s + (Number(t.funding) || 0), 0);
  const avgWin = wins.length ? grossWin / wins.length : 0;
  const avgLoss = losses.length ? grossLoss / losses.length : 0;
  const winRate = n ? (wins.length / n) * 100 : 0;
  // trend bieżącej serii
  let streak = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const v = net(list[i]);
    if (!v) continue;
    if (streak === 0) streak = v > 0 ? 1 : -1;
    else if ((v > 0) === (streak > 0)) streak += streak > 0 ? 1 : -1;
    else break;
  }
  const days = new Map();
  for (const t of list) days.set(dayKey(t.closedAt), (days.get(dayKey(t.closedAt)) || 0) + net(t));
  const dayVals = [...days.values()];
  return {
    n, wins: wins.length, losses: losses.length, total, grossWin, grossLoss, winRate,
    pf: grossLoss ? grossWin / Math.abs(grossLoss) : grossWin > 0 ? Infinity : 0,
    avgWin, avgLoss, payoff: avgLoss ? avgWin / Math.abs(avgLoss) : 0,
    expectancy: n ? total / n : 0,
    best: n ? Math.max(...list.map(net)) : 0, worst: n ? Math.min(...list.map(net)) : 0,
    maxDD, maxW, maxL, streak,
    avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, rCount: rs.length, sumR: rs.reduce((a, b) => a + b, 0),
    avgHold: holds.length ? holds.reduce((a, b) => a + b, 0) / holds.length : null,
    fees, funding,
    greenDays: dayVals.filter((v) => v > 0).length, redDays: dayVals.filter((v) => v < 0).length,
    bestDay: dayVals.length ? Math.max(...dayVals) : 0, worstDay: dayVals.length ? Math.min(...dayVals) : 0,
    journaled: list.filter((t) => t.notes || t.screenshots?.length || t.setup).length,
  };
}

function groupStats(trades, keyFn) {
  const m = new Map();
  for (const t of trades) {
    let keys = keyFn(t);
    if (!Array.isArray(keys)) keys = [keys];
    for (const k of keys) {
      if (k === undefined || k === null || k === '') continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(t);
    }
  }
  return [...m.entries()].map(([k, list]) => {
    const st = calcStats(list);
    return { key: k, n: st.n, total: st.total, winRate: st.winRate, avg: st.expectancy, pf: st.pf, avgR: st.avgR };
  });
}

// ====================== routing ======================
const VIEWS = { now: 'Teraz', journal: 'Dziennik', results: 'Wyniki', chart: 'Wykres', settings: 'Ustawienia' };
const ALIASES = { dashboard: 'results', stats: 'results', eval: 'results', live: 'now', calendar: 'journal' };
let currentView = '';
let viewCleanup = [];
function route() {
  let [v, arg] = (location.hash.replace(/^#\/?/, '') || 'now').split('/');
  if (v === 'calendar') store.set('journalMode', 'calendar');
  v = ALIASES[v] || v;
  const view = VIEWS[v] ? v : 'now';
  viewCleanup.forEach((f) => f()); viewCleanup = [];
  currentView = view;
  $$('#nav a').forEach((x) => x.classList.toggle('active', x.dataset.v === view || (view === 'chart' && x.dataset.v === 'now')));
  $('#pageTitle').textContent = view === 'chart' && arg ? arg.toUpperCase() : VIEWS[view];
  const el = $('#view');
  el.innerHTML = '';
  ({ now: renderNow, journal: renderJournal, results: renderResults, chart: renderChartView, settings: renderSettings })[view](el, arg);
}
window.addEventListener('hashchange', route);
function rerender() { if (currentView && !['settings', 'now', 'chart'].includes(currentView)) route(); }
function updateNav() {
  const week = Date.now() - 7 * DAY;
  const todo = S.trades.filter((t) => t.closedAt >= week && !t.notes && !t.screenshots?.length).length;
  const jb = $('#jBadge');
  jb.textContent = todo; jb.classList.toggle('hidden', !todo);
  jb.parentElement.title = todo ? `Dziennik – ${todo} trejdów z ostatnich 7 dni bez opisu (2)` : 'Dziennik – trejdy i kalendarz (2)';
}

function periodSeg(onChange) {
  const opts = [['today', 'Dziś'], ['7d', '7D'], ['30d', '30D'], ['90d', '90D'], ['ytd', 'YTD'], ['all', 'Wszystko']];
  const wrap = document.createElement('div');
  wrap.className = 'seg';
  wrap.innerHTML = opts.map(([k, l]) => `<button data-k="${k}" class="${S.period === k ? 'on' : ''}">${l}</button>`).join('');
  wrap.onclick = (e) => {
    const k = e.target.dataset.k; if (!k) return;
    S.period = k; store.set('period', k); onChange();
  };
  return wrap;
}

function chartOpts(el, extra = {}) {
  const css = getComputedStyle(document.documentElement);
  const text = css.getPropertyValue('--muted').trim();
  const line = css.getPropertyValue('--line').trim();
  return {
    width: el.clientWidth, height: el.clientHeight,
    layout: { background: { type: 'solid', color: 'transparent' }, textColor: text, fontFamily: getComputedStyle(document.body).fontFamily },
    grid: { vertLines: { color: line }, horzLines: { color: line } },
    rightPriceScale: { borderColor: line }, timeScale: { borderColor: line, timeVisible: true, secondsVisible: false },
    crosshair: { mode: 0 },
    localization: { locale: 'pl-PL', priceFormatter: (p) => fmtPrice(p) },
    ...extra,
  };
}
function makeChart(el, extra) {
  const chart = LC.createChart(el, chartOpts(el, extra));
  const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }));
  ro.observe(el);
  viewCleanup.push(() => { ro.disconnect(); try { chart.remove(); } catch {} });
  return chart;
}
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// ====================== dashboard ======================
function kpi(label, value, sub = '', c = '') {
  return `<div class="kpi"><div class="l">${label}</div><div class="v ${c}">${value}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
}

function renderDashboard(el) {
  const trades = S.trades.filter((t) => inPeriod(t));
  const st = calcStats(trades);
  const head = document.createElement('div');
  head.className = 'row'; head.style.marginBottom = '14px';
  head.appendChild(periodSeg(() => route()));
  const info = document.createElement('span'); info.className = 'muted'; info.style.marginLeft = 'auto';
  info.textContent = `${st.n} trejdów · opisanych ${st.journaled}/${st.n}`;
  head.appendChild(info);
  el.appendChild(head);

  if (!S.trades.length) {
    el.insertAdjacentHTML('beforeend', `<div class="card empty"><div class="big">📒</div><h2>Twój dziennik jest pusty</h2>
      <p>${S.settings.hasKeys ? 'Kliknij <b>Sync Bybit</b>, żeby pobrać historię trejdów.' : 'Podłącz Bybit w <a href="#/settings">Ustawieniach</a> (klucz Read-Only), a trejdy pobiorą się automatycznie.'}<br>Możesz też dodać trejd ręcznie przyciskiem <b>+ Trejd</b>.</p><button class="btn" onclick="Backend.loadDemo();loadTrades()">Podgląd na danych demo</button></div>`);
    return;
  }

  el.insertAdjacentHTML('beforeend', `<div class="kpis">
    ${kpi('Net PnL', fmtMoney(st.total), `${S.settings.currency || 'USDT'} · fee ${fmtMoney(-Math.abs(st.fees), false)}`, cls(st.total))}
    ${kpi('Win rate', fmtPct(st.winRate), `${st.wins}W / ${st.losses}L`)}
    ${kpi('Profit factor', st.pf === Infinity ? '∞' : fmtNum(st.pf), `payoff ${fmtNum(st.payoff)}`, st.pf >= 1 ? 'pos' : 'neg')}
    ${kpi('Expectancy', fmtMoney(st.expectancy), 'na trejd', cls(st.expectancy))}
    ${kpi('Śr. zysk / strata', `<span class="pos">${fmtMoney(st.avgWin, false, 1)}</span> <span class="dim">/</span> <span class="neg">${fmtMoney(st.avgLoss, false, 1)}</span>`)}
    ${kpi('Śr. R', st.avgR === null ? '—' : fmtNum(st.avgR) + 'R', st.rCount ? `Σ ${fmtNum(st.sumR, 1)}R z ${st.rCount} trejdów` : 'ustaw SL/ryzyko', cls(st.avgR))}
    ${kpi('Max drawdown', fmtMoney(st.maxDD), `seria: ${st.maxW}W max / ${st.maxL}L max`, 'neg')}
    ${kpi('Seria', st.streak ? (st.streak > 0 ? st.streak + ' W' : -st.streak + ' L') : '—', `dni: ${st.greenDays} zielonych / ${st.redDays} czerwonych`, cls(st.streak))}
  </div>
  <div class="grid split">
    <div class="card"><h3>Krzywa kapitału <span class="right muted" id="eqInfo"></span></h3><div class="chart-box" id="eqChart"></div></div>
    <div class="card"><h3>Otwarte pozycje <a class="right" href="#/now">wszystkie →</a></h3><div id="dashPos"></div></div>
  </div>
  <div class="grid split" style="margin-top:14px">
    <div class="card"><h3>Dzienny PnL</h3><div class="chart-box sm" id="dayChart"></div></div>
    <div class="card"><h3>Symbole</h3><div id="dashSyms"></div></div>
  </div>
  <div class="card" style="margin-top:14px"><h3>Ostatnie trejdy <a class="right" href="#/journal">dziennik →</a></h3><div class="tbl-wrap" id="dashRecent"></div></div>`);

  // equity
  const sorted = trades.slice().sort((a, b) => a.closedAt - b.closedAt);
  const eqEl = $('#eqChart');
  const ch = makeChart(eqEl, { timeScale: { borderColor: cssVar('--line'), timeVisible: true } });
  const base = ch.addBaselineSeries({
    baseValue: { type: 'price', price: 0 }, lineWidth: 2,
    topLineColor: cssVar('--green'), topFillColor1: 'rgba(34,197,94,.28)', topFillColor2: 'rgba(34,197,94,.02)',
    bottomLineColor: cssVar('--red'), bottomFillColor1: 'rgba(244,63,94,.02)', bottomFillColor2: 'rgba(244,63,94,.28)',
  });
  let eq = 0, lastT = 0;
  const pts = [];
  if (sorted.length) { const t0 = localSec(sorted[0].closedAt) - 60; pts.push({ time: t0, value: 0 }); lastT = t0; }
  for (const t of sorted) {
    eq += net(t);
    let time = localSec(t.closedAt);
    if (time <= lastT) time = lastT + 1;
    lastT = time;
    pts.push({ time, value: +eq.toFixed(4) });
  }
  base.setData(pts);
  ch.timeScale().fitContent();
  $('#eqInfo').textContent = S.settings.startBalance ? `kapitał startowy ${fmtMoney(S.settings.startBalance, false)} → ${fmtMoney(S.settings.startBalance + eq, false)} (${fmtPct((eq / S.settings.startBalance) * 100)})` : '';

  // daily
  const days = new Map();
  for (const t of sorted) days.set(dayKey(t.closedAt), (days.get(dayKey(t.closedAt)) || 0) + net(t));
  const dch = makeChart($('#dayChart'), { timeScale: { borderColor: cssVar('--line'), timeVisible: false } });
  const hs = dch.addHistogramSeries({ priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
  hs.setData([...days.entries()].map(([d, v]) => ({ time: d, value: +v.toFixed(2), color: v >= 0 ? cssVar('--green') : cssVar('--red') })));
  dch.timeScale().fitContent();

  // positions
  renderDashPositions();

  // symbols
  const syms = groupStats(trades, (t) => t.symbol).sort((a, b) => b.total - a.total);
  const maxAbs = Math.max(1, ...syms.map((s) => Math.abs(s.total)));
  $('#dashSyms').innerHTML = syms.length ? `<table class="tbl bd"><tbody>${syms.slice(0, 8).map((s) => `<tr onclick="location.hash='#/journal';S.filters.q='${esc(s.key)}'">
    <td class="sym">${esc(s.key)}</td><td class="r muted">${s.n}×</td><td class="r muted">${fmtPct(s.winRate, 0)}</td><td class="r num ${cls(s.total)}">${fmtMoney(s.total)}</td>
    <td class="barcell"><span class="bar" style="width:${(Math.abs(s.total) / maxAbs) * 100}%;background:${s.total >= 0 ? 'var(--green)' : 'var(--red)'}"></span></td></tr>`).join('')}</tbody></table>` : '<div class="muted">—</div>';

  $('#dashRecent').innerHTML = tradesTable(sorted.slice(-10).reverse(), false);
  bindTradeRows($('#dashRecent'), sorted.slice(-10).reverse());
}

function renderDashPositions() {
  const el = $('#dashPos'); if (!el) return;
  if (!S.positions.length) { el.innerHTML = `<div class="muted" style="padding:20px 0;text-align:center">${S.conn.private === 'live' ? 'Brak otwartych pozycji' : 'Live tracking nieaktywny'}</div>`; return; }
  el.innerHTML = `<table class="tbl"><tbody>${S.positions.map((p) => `<tr onclick="location.hash='#/now'">
    <td><span class="sym">${esc(p.symbol)}</span> <span class="pill ${p.side.toLowerCase()}">${p.side}</span></td>
    <td class="r num muted">${fmtPrice(p.markPrice)}</td>
    <td class="r num ${cls(p.unrealisedPnl)}">${fmtMoney(p.unrealisedPnl)}</td></tr>`).join('')}</tbody></table>`;
}

// ====================== trades table ======================
function tradeR(t) { const r = rOf(t); return r === null ? '<span class="dim">—</span>' : `<span class="${cls(r)}">${fmtNum(r, 1)}R</span>`; }
function tradesTable(list, sortable = true) {
  const f = S.filters;
  const th = (k, l, r = '') => `<th class="${r}" data-sort="${k}">${l}${sortable && f.sort === k ? (f.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`;
  return `<table class="tbl tbl-trades"><thead><tr>
    ${th('closedAt', 'Data')}${th('symbol', 'Pozycja')}${th('pnl', 'PnL', 'r')}${th('r', 'R', 'r')}${th('setup', 'Setup', 'hide-sm')}<th></th></tr></thead>
    <tbody>${list.map((t) => `<tr data-id="${t.id}">
      <td class="muted">${fmtDate(t.closedAt)}</td>
      <td><span class="sym">${t.favorite ? '<span style="color:var(--accent)">★</span> ' : ''}${esc(t.symbol)}</span> <span class="pill ${String(t.side).toLowerCase()}">${t.side}</span>${t.liquidated ? ' <span class="pill short">LIQ</span>' : ''}</td>
      <td class="r num ${cls(t.pnl)}"><b>${t.backtest ? (t.pnl > 0 ? '+' : '') + fmtNum(t.pnl, 1) + 'R' : fmtMoney(t.pnl)}</b></td>
      <td class="r num">${tradeR(t)}</td>
      <td class="hide-sm">${t.setup ? `<span class="pill tag">${esc(t.setup)}</span>` : ''}</td>
      <td class="r"><span class="icons"><span class="${t.notes ? 'on' : ''}" title="Opis">${ICON.note}</span><span class="${t.screenshots?.length || t.drawings?.length ? 'on' : ''}" title="Wykres / zdjęcia">${ICON.img}</span></span><span class="chev">▾</span></td>
    </tr>`).join('')}</tbody></table>`;
}
function bindTradeRows(root) {
  root.querySelectorAll('tbody tr[data-id]').forEach((tr) => tr.onclick = () => openTrade(tr.dataset.id));
}

// otwiera trejd: przejście do dziennika i rozwinięcie wiersza
let pendingExpand = null, expandedId = null, expandCleanup = null;
function openTrade(id) {
  pendingExpand = id;
  if (currentView === 'journal') { route(); return; }
  location.hash = '#/journal';
}

// ====================== journal ======================
function filterTrades() {
  const f = S.filters;
  const q = f.q.trim().toLowerCase();
  let list = S.trades.filter((t) => {
    if (q && !(t.symbol.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q) || (t.tags || []).some((x) => x.toLowerCase().includes(q)))) return false;
    if (f.side && t.side !== f.side) return false;
    if (f.result === 'win' && !(net(t) > 0)) return false;
    if (f.result === 'loss' && !(net(t) < 0)) return false;
    if (f.result === 'nojournal' && (t.notes || t.screenshots?.length)) return false;
    if (f.result === 'fav' && !t.favorite) return false;
    if (f.setup && t.setup !== f.setup) return false;
    if (f.from && t.closedAt < new Date(f.from + 'T00:00').getTime()) return false;
    if (f.to && t.closedAt > new Date(f.to + 'T23:59:59').getTime()) return false;
    return true;
  });
  const key = f.sort;
  const val = (t) => key === 'r' ? (rOf(t) ?? -1e9) : t[key];
  list.sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * f.dir; });
  return list;
}

function collapseTrade() {
  if (expandCleanup) expandCleanup();
  expandCleanup = null;
  $$('.exp-row').forEach((r) => r.remove());
  $$('tr.open').forEach((r) => r.classList.remove('open'));
}

function renderJournal(el) {
  const mode = store.get('journalMode', 'list');
  const modeSeg = `<div class="seg journal-mode"><button data-jm="list" class="${mode === 'list' ? 'on' : ''}">☰ Lista</button><button data-jm="calendar" class="${mode === 'calendar' ? 'on' : ''}">▦ Kalendarz</button></div>`;
  const bindMode = () => $$('[data-jm]').forEach((b) => b.onclick = () => { store.set('journalMode', b.dataset.jm); route(); });
  if (mode === 'calendar') {
    el.innerHTML = `<div class="row" style="margin-bottom:12px">${modeSeg}</div><div id="calBox"></div>`;
    bindMode();
    renderCalendar($('#calBox'));
    return;
  }
  const f = S.filters;
  if (pendingExpand && !filterTrades().some((t) => t.id === pendingExpand)) Object.assign(S.filters, { q: '', side: '', result: '', setup: '', from: '', to: '' });
  const setups = [...new Set([...(S.settings.setups || []), ...S.trades.map((t) => t.setup).filter(Boolean)])];
  el.innerHTML = `<div class="filters">
    <input type="search" id="fq" placeholder="Szukaj…" value="${esc(f.q)}">
    <select id="fres"><option value="">Wszystkie</option><option value="win" ${f.result === 'win' ? 'selected' : ''}>Zyskowne</option><option value="loss" ${f.result === 'loss' ? 'selected' : ''}>Stratne</option><option value="nojournal" ${f.result === 'nojournal' ? 'selected' : ''}>Bez opisu</option><option value="fav" ${f.result === 'fav' ? 'selected' : ''}>★ Ulubione</option></select>
    <select id="fside"><option value="">Long + Short</option><option ${f.side === 'Long' ? 'selected' : ''}>Long</option><option ${f.side === 'Short' ? 'selected' : ''}>Short</option></select>
    <select id="fsetup"><option value="">Każdy setup</option>${setups.map((s) => `<option ${f.setup === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <input type="date" id="ffrom" value="${f.from}" title="Od"><input type="date" id="fto" value="${f.to}" title="Do">
    ${f.q || f.result || f.side || f.setup || f.from || f.to ? '<button class="btn ghost sm" id="freset">Wyczyść</button>' : ''}
    <span class="muted" id="jsum" style="margin-left:auto"></span>
    ${modeSeg}
  </div>
  <div class="card" style="padding:0"><div class="tbl-wrap" id="jtable"></div></div>`;

  const draw = () => {
    store.set('filters', S.filters);
    collapseTrade();
    const list = filterTrades();
    const st = calcStats(list);
    $('#jsum').innerHTML = `${st.n} trejdów · <b class="num ${cls(st.total)}">${fmtMoney(st.total)}</b> · WR ${fmtPct(st.winRate, 0)}`;
    const tbl = $('#jtable');
    tbl.innerHTML = list.length ? tradesTable(list) : `<div class="empty">${S.trades.length ? 'Brak trejdów dla wybranych filtrów' : 'Brak trejdów – kliknij <b>Sync Bybit</b> albo dodaj trejd ręcznie.'}</div>`;
    tbl.querySelectorAll('tbody tr[data-id]').forEach((tr) => tr.onclick = () => toggleTrade(tr));
    tbl.querySelectorAll('th[data-sort]').forEach((th) => th.onclick = () => {
      const k = th.dataset.sort;
      if (S.filters.sort === k) S.filters.dir *= -1; else { S.filters.sort = k; S.filters.dir = -1; }
      draw();
    });
    const want = pendingExpand || expandedId;
    pendingExpand = null;
    if (want) {
      const tr = tbl.querySelector(`tr[data-id="${CSS.escape(want)}"]`);
      if (tr) { toggleTrade(tr); tr.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    }
  };
  const bind = (id, key, ev = 'change') => $('#' + id).addEventListener(ev, (e) => { S.filters[key] = e.target.value; expandedId = null; draw(); });
  bind('fq', 'q', 'input'); bind('fside', 'side'); bind('fres', 'result'); bind('fsetup', 'setup'); bind('ffrom', 'from'); bind('fto', 'to');
  bindMode();
  const fr = $('#freset'); if (fr) fr.onclick = () => { Object.assign(S.filters, { q: '', side: '', result: '', setup: '', from: '', to: '' }); route(); };
  viewCleanup.push(collapseTrade);
  draw();
}

function toggleTrade(tr) {
  const id = tr.dataset.id;
  const wasOpen = tr.classList.contains('open');
  collapseTrade();
  if (wasOpen) { expandedId = null; return; }
  const t = S.trades.find((x) => x.id === id);
  if (!t) return;
  expandedId = id;
  tr.classList.add('open');
  const er = document.createElement('tr');
  er.className = 'exp-row';
  er.innerHTML = `<td colspan="${tr.children.length}"><div class="trade-panel"></div></td>`;
  tr.after(er);
  expandCleanup = renderTradePanel(er.querySelector('.trade-panel'), t, tr);
}

// ====================== journal form (shared) ======================
function journalFormHTML(o, live = false) {
  const s = S.settings;
  const chips = (list, sel, field, red = false) => list.map((x) => `<span class="chip ${red ? 'red' : ''} ${(sel || []).includes(x) ? 'on' : ''}" data-chip="${field}" data-v="${esc(x)}">${esc(x)}</span>`).join('');
  const setups = [...new Set([...(s.setups || []), o.setup].filter(Boolean))];
  return `<div class="grid jform" style="gap:12px">
    <div class="grid g3">
      <label class="f"><span><i class="dot" style="background:var(--red)"></i>Stop loss</span><input type="number" step="any" data-f="stopLoss" data-num value="${o.stopLoss ?? ''}" placeholder="${o.autoStopLoss ? 'Bybit: ' + o.autoStopLoss : '—'}"></label>
      <label class="f"><span><i class="dot" style="background:var(--green)"></i>Take profit</span><input type="number" step="any" data-f="takeProfit" data-num value="${o.takeProfit ?? ''}" placeholder="${o.autoTakeProfit ? 'Bybit: ' + o.autoTakeProfit : '—'}"></label>
      <label class="f"><span><i class="dot" style="background:#f97316"></i>Inwalidacja</span><input type="number" step="any" data-f="invalidation" data-num value="${o.invalidation ?? ''}" placeholder="—"></label>
    </div>
    <label class="f">${live ? 'Plan / teza' : 'Opis'}<textarea data-f="notes" rows="4" placeholder="${live ? 'Dlaczego wchodzę? Co unieważnia pomysł? Gdzie cel?' : 'Co się wydarzyło, czy trzymałeś się planu, czego się nauczyłeś…'}">${esc(o.notes || '')}</textarea></label>
    <div class="row" style="gap:16px">
      <label class="f" style="flex:1;min-width:140px">Setup<select data-f="setup"><option value="">—</option>${setups.map((x) => `<option ${o.setup === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label class="f">Ocena<span class="stars" data-stars>${[1, 2, 3, 4, 5].map((i) => `<span data-i="${i}" class="${(o.rating || 0) >= i ? 'on' : ''}">★</span>`).join('')}</span></label>
    </div>
    <details class="more"><summary>Więcej: błędy, emocje, tagi${live ? '' : ', wnioski'}</summary>
      <div class="grid" style="gap:12px;margin-top:10px">
        <div class="f"><span class="muted" style="font-size:12px">Błędy</span><div class="list-edit">${chips(s.mistakes || [], o.mistakes, 'mistakes', true)}</div></div>
        <div class="f"><span class="muted" style="font-size:12px">Emocje</span><div class="list-edit">${chips(s.emotions || [], o.emotions, 'emotions')}</div></div>
        <div class="f"><span class="muted" style="font-size:12px">Tagi</span><div class="list-edit" data-tags><input type="text" data-taginput placeholder="+ tag (Enter)" style="width:130px;padding:3px 8px;border-radius:20px"></div></div>
        <label class="f">Ryzyko $ (gdy brak SL – do liczenia R)<input type="number" step="any" data-f="risk" data-num value="${o.risk ?? ''}" placeholder="auto z SL"></label>
        ${live ? '' : `<label class="f">Wnioski / lekcja<textarea data-f="lesson" rows="2" placeholder="Co następnym razem zrobię inaczej?">${esc(o.lesson || '')}</textarea></label>`}
      </div>
    </details>
    <span class="save-ind" data-saveind></span>
  </div>`;
}

function bindJournalForm(root, o, saveFn) {
  const ind = root.querySelector('[data-saveind]');
  let pending = {};
  const flush = debounce(async () => {
    const p = pending; pending = {};
    ind.textContent = 'Zapisywanie…';
    try { await saveFn(p); ind.textContent = '✓ Zapisano'; } catch (e) { ind.textContent = '⚠ ' + e.message; }
  }, 500);
  const queue = (k, v) => { o[k] = v; pending[k] = v; flush(); };
  root.querySelectorAll('[data-f]').forEach((inp) => {
    const ev = inp.tagName === 'SELECT' ? 'change' : 'input';
    inp.addEventListener(ev, () => {
      let v = inp.value;
      if (inp.hasAttribute('data-num')) v = v === '' ? null : Number(v);
      queue(inp.dataset.f, v);
    });
  });
  const stars = root.querySelector('[data-stars]');
  if (stars) stars.onclick = (e) => {
    const i = Number(e.target.dataset.i); if (!i) return;
    const v = o.rating === i ? 0 : i;
    stars.querySelectorAll('span').forEach((s) => s.classList.toggle('on', Number(s.dataset.i) <= v));
    queue('rating', v);
  };
  root.querySelectorAll('[data-chip]').forEach((c) => c.onclick = () => {
    const f = c.dataset.chip, v = c.dataset.v;
    const arr = new Set(o[f] || []);
    arr.has(v) ? arr.delete(v) : arr.add(v);
    c.classList.toggle('on');
    queue(f, [...arr]);
  });
  const tagsBox = root.querySelector('[data-tags]');
  const tagInput = root.querySelector('[data-taginput]');
  const redrawTags = () => {
    tagsBox.querySelectorAll('[data-tag]').forEach((x) => x.remove());
    for (const t of o.tags || []) {
      const ch = document.createElement('span');
      ch.className = 'chip on'; ch.dataset.tag = t; ch.innerHTML = `#${esc(t)} <span class="x">×</span>`;
      ch.onclick = () => { o.tags = o.tags.filter((x) => x !== t); queue('tags', o.tags); redrawTags(); };
      tagsBox.insertBefore(ch, tagInput);
    }
  };
  redrawTags();
  tagInput.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ',') && tagInput.value.trim()) {
      e.preventDefault();
      o.tags = [...new Set([...(o.tags || []), tagInput.value.trim().replace(/^#/, '')])];
      tagInput.value = '';
      queue('tags', o.tags); redrawTags();
    }
  });
  // zmiana poziomu z wykresu (przeciąganie linii)
  return {
    setLevel(field, value, preview) {
      const inp = root.querySelector(`[data-f="${field}"]`);
      o[field] = value;
      if (inp) inp.value = value ?? '';
      if (!preview) queue(field, value);
    },
  };
}

// ====================== screenshots (shared) ======================
function shotsHTML() {
  return `<div class="shots" data-shots></div>
    <div class="drop" data-drop style="margin-top:10px">📷 <b>Ctrl+V</b> wkleja screena · przeciągnij lub kliknij<input type="file" accept="image/*" multiple hidden data-file></div>
    <div class="row" style="margin-top:8px"><input type="text" data-url placeholder="Link ze snapshotu TradingView (tradingview.com/x/…)" style="flex:1"><button class="btn sm" data-urlbtn>Dodaj link</button></div>`;
}
let activeShots = null;
function bindShots(root, o, type, id) {
  const box = root.querySelector('[data-shots]');
  activeShots = root;
  root.addEventListener('pointerdown', () => { activeShots = root; });
  const draw = () => {
    box.innerHTML = (o.screenshots || []).map((s, i) => `<div class="shot"><img src="${esc(s.url)}" data-i="${i}" loading="lazy">${s.caption ? `<div class="cap">${esc(s.caption)}</div>` : ''}<button class="del" data-del="${s.id}" title="Usuń">✕</button></div>`).join('');
    box.querySelectorAll('img').forEach((img) => img.onclick = () => lightbox(o.screenshots, Number(img.dataset.i)));
    box.querySelectorAll('[data-del]').forEach((b) => b.onclick = async (e) => {
      e.stopPropagation();
      if (!confirm('Usunąć zdjęcie?')) return;
      o.screenshots = await api(`/api/${type}/${encodeURIComponent(id)}/screenshots/${b.dataset.del}`, { method: 'DELETE' });
      draw();
    });
  };
  const upload = async (files, kind = 'chart') => {
    files = [...files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f, f.name || 'screenshot.png'));
    fd.append('kind', kind);
    try { o.screenshots = await api(`/api/${type}/${encodeURIComponent(id)}/screenshots`, { method: 'POST', body: fd }); draw(); toast('Dodano zdjęcie', '', 'ok', 2000); } catch (e) { toast('Błąd uploadu', e.message, 'err'); }
  };
  const drop = root.querySelector('[data-drop]');
  const file = root.querySelector('[data-file]');
  drop.onclick = () => file.click();
  file.onchange = () => upload(file.files);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files); };
  const onPaste = (e) => {
    if (!root.isConnected) return document.removeEventListener('paste', onPaste);
    if (activeShots !== root) return;
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); upload(files); }
    else {
      const txt = e.clipboardData?.getData('text') || '';
      if (/tradingview\.com\/x\//.test(txt) && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) { e.preventDefault(); addUrl(txt); }
    }
  };
  document.addEventListener('paste', onPaste);
  root._cleanupPaste = () => document.removeEventListener('paste', onPaste);
  const urlIn = root.querySelector('[data-url]');
  const addUrl = async (u) => {
    try { o.screenshots = await api(`/api/${type}/${encodeURIComponent(id)}/screenshot-url`, { method: 'POST', body: { url: u } }); urlIn.value = ''; draw(); toast('Dodano zdjęcie z linku', '', 'ok', 2000); } catch (e) { toast('Nie udało się dodać', e.message, 'err'); }
  };
  root.querySelector('[data-urlbtn]').onclick = () => urlIn.value.trim() && addUrl(urlIn.value.trim());
  urlIn.onkeydown = (e) => { if (e.key === 'Enter' && urlIn.value.trim()) addUrl(urlIn.value.trim()); };
  draw();
  return { upload, draw };
}

function lightbox(list, i) {
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  const show = () => { lb.innerHTML = `<img src="${esc(list[i].url)}"><button class="nav-btn" style="left:0" data-d="-1">‹</button><button class="nav-btn" style="right:0" data-d="1">›</button>`; };
  show();
  lb.onclick = (e) => { if (e.target.dataset.d) { i = (i + Number(e.target.dataset.d) + list.length) % list.length; show(); } else close(); };
  const key = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') { i = (i + 1) % list.length; show(); } if (e.key === 'ArrowLeft') { i = (i - 1 + list.length) % list.length; show(); } e.stopPropagation(); };
  const close = () => { lb.remove(); document.removeEventListener('keydown', key, true); };
  document.addEventListener('keydown', key, true);
  document.body.appendChild(lb);
}

// ====================== trade panel (rozwinięty wiersz) ======================
function renderTradePanel(el, t, row) {
  const r = rOf(t);
  const roe = t.entryValue && t.leverage ? (t.pnl / (t.entryValue / t.leverage)) * 100 : null;
  el.innerHTML = `<div class="tp-grid">
      <div class="tp-left"><div data-chart></div></div>
      <aside class="tp-side">
        <div class="row" style="justify-content:space-between">
          <h4>${esc(t.symbol)} · ${t.side}</h4>
          <div class="tp-actions">${t.source === 'manual' ? '<button class="btn sm ghost" data-edit title="Edytuj dane">✎</button>' : ''}<button class="btn sm ghost" data-fav title="Ulubiony">${t.favorite ? '★' : '☆'}</button><button class="btn sm ghost danger" data-del title="Usuń trejd">🗑</button></div>
        </div>
        <div class="tp-facts">
          <div><div class="l">PnL</div><div class="v ${cls(t.pnl)}">${fmtMoney(t.pnl)}</div></div>
          <div><div class="l">Wynik R</div><div class="v ${cls(r)}">${r === null ? '—' : fmtNum(r, 2) + 'R'}</div></div>
          <div><div class="l">ROE</div><div class="v ${cls(roe)}">${fmtPct(roe)}</div></div>
          <div><div class="l">Wejście</div><div class="v">${fmtPrice(t.entryPrice)}</div></div>
          <div><div class="l">Wyjście</div><div class="v">${fmtPrice(t.exitPrice)}</div></div>
          <div><div class="l">Ilość</div><div class="v">${fmtQty(t.qty)}</div></div>
          <div><div class="l">Czas</div><div class="v">${t.openedAt ? fmtDur(t.closedAt - t.openedAt) : '—'}</div></div>
          <div><div class="l">Dźwignia</div><div class="v">${t.leverage ? fmtNum(t.leverage, 0) + 'x' : '—'}</div></div>
          <div><div class="l">Opłaty</div><div class="v neg">${t.fees ? fmtMoney(-Math.abs(t.fees)) : '—'}</div></div>
        </div>
        <div data-jform>${journalFormHTML(t)}</div>
        <div><h4 style="margin-bottom:8px">Zdjęcia</h4>${shotsHTML()}</div>
      </aside>
    </div>`;
  const save = (patch) => api('/api/trades/' + t.id, { method: 'PUT', body: patch });
  const updateRow = () => {
    if (!row?.isConnected) return;
    row.children[3].innerHTML = tradeR(t);
    row.querySelector('.icons').innerHTML = `<span class="${t.notes ? 'on' : ''}">${ICON.note}</span><span class="${t.screenshots?.length || t.drawings?.length ? 'on' : ''}">${ICON.img}</span>`;
  };
  const form = bindJournalForm($('[data-jform]', el), t, async (patch) => { await save(patch); updateRow(); });
  const shots = bindShots(el, t, 'trade', t.id);
  const chart = TradeChart($('[data-chart]', el), t, {
    mode: 'trade', category: t.category, symbol: t.symbol,
    levels: () => ({ entry: t.entryPrice, sl: t.stopLoss, tp: t.takeProfit, inv: t.invalidation }),
    onLevel: (f, v, preview) => form.setLevel(f, v, preview),
    onDrawings: async (d) => { await save({ drawings: d }); updateRow(); },
    onSnapshot: (file) => shots.upload([file], 'auto'),
    title: () => `${t.symbol} ${t.side}  ${fmtMoney(t.pnl)}${rOf(t) !== null ? '  ' + fmtNum(rOf(t), 1) + 'R' : ''}  ·  ${fmtDate(t.closedAt)}`,
  });
  $('[data-fav]', el).onclick = async (e) => { t.favorite = !t.favorite; e.target.textContent = t.favorite ? '★' : '☆'; await save({ favorite: t.favorite }); };
  $('[data-del]', el).onclick = async () => {
    if (!confirm(`Usunąć trejd ${t.symbol} ${fmtMoney(t.pnl)}? Tej operacji nie można cofnąć.`)) return;
    await api('/api/trades/' + t.id, { method: 'DELETE' });
    S.trades = S.trades.filter((x) => x.id !== t.id);
    S.allTrades = S.allTrades.filter((x) => x.id !== t.id);
    expandedId = null;
    route();
  };
  const ed = $('[data-edit]', el); if (ed) ed.onclick = () => manualTradeModal(t);
  return () => { chart.destroy(); el._cleanupPaste && el._cleanupPaste(); };
}

// ====================== manual trade modal ======================
function manualTradeModal(existing) {
  const t = existing || { side: 'Long', category: 'linear', closedAt: Date.now() };
  const ov = document.createElement('div');
  ov.className = 'overlay'; ov.style.justifyContent = 'center';
  ov.innerHTML = `<div class="modal"><h2>${existing ? 'Edytuj trejd' : 'Nowy trejd'}</h2>
    <form class="grid" style="gap:12px">
      <div class="grid g3">
        <label class="f">Symbol<input type="text" name="symbol" required value="${esc(t.symbol || '')}" placeholder="BTCUSDT"></label>
        <label class="f">Kierunek<select name="side"><option ${t.side === 'Long' ? 'selected' : ''}>Long</option><option ${t.side === 'Short' ? 'selected' : ''}>Short</option></select></label>
        <label class="f">Status<select name="status"><option value="closed" ${t.status !== 'open' ? 'selected' : ''}>Zamknięty</option><option value="open" ${t.status === 'open' ? 'selected' : ''}>Otwarty / plan</option></select></label>
      </div>
      <div class="grid g3">
        <label class="f">Cena wejścia<input type="number" step="any" name="entryPrice" value="${t.entryPrice ?? ''}"></label>
        <label class="f">Cena wyjścia<input type="number" step="any" name="exitPrice" value="${t.exitPrice ?? ''}"></label>
        <label class="f">Ilość<input type="number" step="any" name="qty" value="${t.qty ?? ''}"></label>
      </div>
      <div class="grid g3">
        <label class="f">PnL (puste = auto)<input type="number" step="any" name="pnl" value="${existing ? t.pnl ?? '' : ''}"></label>
        <label class="f">Opłaty<input type="number" step="any" name="fees" value="${t.fees ?? ''}"></label>
        <label class="f">Dźwignia<input type="number" step="any" name="leverage" value="${t.leverage ?? ''}"></label>
      </div>
      <div class="grid g2">
        <label class="f">Otwarcie<input type="datetime-local" name="openedAt" value="${toLocalInput(t.openedAt)}"></label>
        <label class="f">Zamknięcie<input type="datetime-local" name="closedAt" value="${toLocalInput(t.closedAt)}"></label>
      </div>
      <div class="grid g2">
        <label class="f">Rynek<select name="category"><option value="linear" ${t.category === 'linear' ? 'selected' : ''}>USDT Perp (linear)</option><option value="inverse" ${t.category === 'inverse' ? 'selected' : ''}>Inverse</option><option value="spot" ${t.category === 'spot' ? 'selected' : ''}>Spot</option></select></label>
        <label class="f">Giełda<input type="text" name="exchange" value="${esc(t.exchange || 'Bybit')}"></label>
      </div>
      <div class="row" style="justify-content:flex-end;margin-top:6px"><button type="button" class="btn ghost" data-cancel>Anuluj</button><button class="btn primary">${existing ? 'Zapisz' : 'Dodaj i opisz →'}</button></div>
    </form></div>`;
  document.body.appendChild(ov);
  ov.onclick = (e) => { if (e.target === ov || e.target.dataset.cancel !== undefined) ov.remove(); };
  $('form', ov).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const b = {};
    for (const [k, v] of fd.entries()) {
      if (['entryPrice', 'exitPrice', 'qty', 'pnl', 'fees', 'leverage'].includes(k)) b[k] = v === '' ? null : Number(v);
      else if (k === 'openedAt' || k === 'closedAt') b[k] = fromLocalInput(v);
      else b[k] = v;
    }
    if (b.pnl === null && b.entryPrice && b.exitPrice && b.qty) {
      b.pnl = +(((b.side === 'Short' ? -1 : 1) * (b.exitPrice - b.entryPrice) * b.qty) - (b.fees || 0)).toFixed(6);
    }
    if (b.entryPrice && b.qty) b.entryValue = b.entryPrice * b.qty;
    if (!existing) b.accountId = S.account;
    try {
      let saved;
      if (existing) saved = await api('/api/trades/' + existing.id, { method: 'PUT', body: b });
      else saved = await api('/api/trades', { method: 'POST', body: b });
      const i = S.trades.findIndex((x) => x.id === saved.id);
      if (i >= 0) S.trades[i] = saved; else { S.trades.push(saved); S.allTrades.push(saved); }
      ov.remove();
      openTrade(saved.id);
    } catch (err) { toast('Błąd', err.message, 'err'); }
  };
}

// ====================== live positions ======================
const openPos = new Set(store.get('openPos', []));
let liveBuilt = '';
const lastUpnl = {};
const liveCharts = {};
function destroyLiveCharts() { for (const k of Object.keys(liveCharts)) { liveCharts[k](); delete liveCharts[k]; } }
function renderLive(el) {
  el.innerHTML = `<div class="row" style="margin-bottom:12px">
      <span class="status-dot" id="liveConn"></span><span class="muted" id="liveErr" style="font-size:12px"></span>
      <button class="btn sm" id="liveRefresh" style="margin-left:auto">↻ Odśwież</button>
    </div>
    <div class="live-list" id="livePos"></div>`;
  $('#liveRefresh').onclick = async () => { try { const r = await api('/api/live/refresh', { method: 'POST' }); S.allPositions = r.positions; S.allOrders = r.orders; S.wallets = r.wallets; S.conns = r.conns; applyAccount(); liveUpdate(); } catch (e) { toast('Błąd', e.message, 'err'); } };
  liveBuilt = '';
  viewCleanup.push(() => { destroyLiveCharts(); liveBuilt = ''; });
  liveUpdate();
}
function liveUpdate() {
  updateTopbar();
  const box = $('#livePos');
  if (!box) return;
  const c = S.conn;
  const ce = $('#liveConn');
  ce.className = 'status-dot ' + (c.private === 'live' ? 'live' : c.private === 'error' ? 'err' : c.private === 'off' ? '' : 'warn');
  ce.textContent = c.private === 'live' ? 'Połączono z Bybit na żywo' : c.private === 'off' ? 'Śledzenie wyłączone' : c.private === 'error' ? 'Błąd połączenia' : 'Łączenie…';
  $('#liveErr').textContent = c.error || '';
  if (!S.positions.length) {
    destroyLiveCharts();
    box.innerHTML = `<div class="card empty"><div class="big">🎯</div>${S.settings.hasKeys ? 'Brak otwartych pozycji.<br>Gdy otworzysz pozycję na Bybit, pojawi się tutaj – rozwiń ją, zaznacz SL/TP/inwalidację na wykresie i zapisz plan. Po zamknięciu wszystko trafi do dziennika.' : 'Podłącz klucz API w <a href="#/settings">Ustawieniach</a>.'}</div>`;
    liveBuilt = '';
    return;
  }
  const keys = S.positions.map((p) => p.key).sort().join(',');
  if (keys !== liveBuilt) {
    destroyLiveCharts();
    box.innerHTML = '';
    for (const p of S.positions) buildPosCard(box, p);
    liveBuilt = keys;
  }
  for (const p of S.positions) {
    const card = box.querySelector(`.pos-card[data-key="${CSS.escape(p.key)}"]`);
    if (!card) continue;
    const d = S.drafts[p.key] || {};
    const u = card.querySelector('[data-u]');
    u.textContent = fmtMoney(p.unrealisedPnl);
    u.className = 'num pnl ' + cls(p.unrealisedPnl);
    const prev = lastUpnl[p.key];
    if (prev !== undefined && prev !== p.unrealisedPnl) { u.classList.remove('flash-up', 'flash-down'); void u.offsetWidth; u.classList.add(p.unrealisedPnl > prev ? 'flash-up' : 'flash-down'); }
    lastUpnl[p.key] = p.unrealisedPnl;
    const margin = p.positionIM || (p.leverage ? (p.entryPrice * p.size) / p.leverage : 0);
    const sl = d.stopLoss || p.stopLoss, tp = d.takeProfit || p.takeProfit;
    const risk = d.risk || (sl ? Math.abs(p.entryPrice - sl) * p.size : null);
    card.querySelector('[data-roe]').textContent = [margin ? fmtPct((p.unrealisedPnl / margin) * 100, 1) : '', risk ? fmtNum(p.unrealisedPnl / risk, 1) + 'R' : ''].filter(Boolean).join(' · ');
    card.querySelector('[data-mid]').innerHTML = `${fmtPrice(p.entryPrice)} → <b>${fmtPrice(p.markPrice)}</b>` +
      `<span class="hide-sm"> · SL ${sl ? fmtPrice(sl) : '<span class="neg">brak</span>'}${tp ? ' · TP ' + fmtPrice(tp) : ''}</span>`;
  }
}
function buildPosCard(box, p) {
  const d = S.drafts[p.key] || (S.drafts[p.key] = { key: p.key, screenshots: [], tags: [], mistakes: [], emotions: [], drawings: [] });
  const card = document.createElement('div');
  card.className = 'pos-card'; card.dataset.key = p.key;
  card.innerHTML = `<div class="pos-row" data-toggle>
      <div><span class="sym">${esc(p.symbol)}</span> <span class="pill ${p.side.toLowerCase()}">${p.side} ${fmtNum(p.leverage, 0)}x</span></div>
      <div class="muted num pos-mid" data-mid></div>
      <div class="pos-pnl"><span data-u></span><span class="muted" data-roe></span></div>
      <span class="chev">▾</span>
    </div>
    <div class="pos-exp hidden" data-exp></div>`;
  box.appendChild(card);
  const exp = card.querySelector('[data-exp]');
  const open = () => {
    card.classList.add('open'); exp.classList.remove('hidden');
    exp.innerHTML = `<div class="tp-grid"><div class="tp-left"><div data-chart></div><div data-orders></div></div>
      <aside class="tp-side">${calcHTML()}<div data-jform>${journalFormHTML(d, true)}</div><div><h4 style="margin-bottom:8px">Zdjęcia</h4>${shotsHTML()}</div></aside></div>`;
    const cur = () => S.positions.find((x) => x.key === p.key) || p;
    const save = (patch) => api('/api/drafts/' + encodeURIComponent(p.key), { method: 'PUT', body: patch });
    const form = bindJournalForm(exp.querySelector('[data-jform]'), d, save);
    const shots = bindShots(exp, d, 'draft', p.key);
    const chart = TradeChart(exp.querySelector('[data-chart]'), d, liveChartOpts({
      symbol: p.symbol, category: p.category, o: d,
      saveLevel: (f, v) => form.setLevel(f, v, false),
      onDrawings: (list) => save({ drawings: list }),
      onSnapshot: (file) => shots.upload([file], 'auto'),
    }));
    const ob = registerOrderBox(exp.querySelector('[data-orders]'), p.symbol, p.category);
    bindCalc(exp, () => { const c = cur(); return { entry: c.markPrice || c.entryPrice, sl: d.stopLoss || c.stopLoss }; });
    liveCharts[p.key] = () => { chart.destroy(); ob(); exp._cleanupPaste && exp._cleanupPaste(); };
  };
  const close = () => {
    card.classList.remove('open'); exp.classList.add('hidden');
    if (liveCharts[p.key]) { liveCharts[p.key](); delete liveCharts[p.key]; }
    exp.innerHTML = '';
  };
  card.querySelector('[data-toggle]').onclick = () => {
    if (card.classList.contains('open')) { close(); openPos.delete(p.key); } else { open(); openPos.add(p.key); }
    store.set('openPos', [...openPos]);
  };
  if (openPos.has(p.key) || S.positions.length === 1) open();
}

// ====================== wykres live: wspólne opcje + zlecenia ======================
function posFor(symbol, category) { return S.positions.find((x) => x.symbol === symbol && x.category === category); }
const accBody = (o) => ({ accountId: S.account, ...o });
function liveChartOpts({ symbol, category, o, saveLevel, onDrawings, onSnapshot }) {
  const trading = () => !!S.settings.tradingEnabled;
  return {
    mode: 'live', category, symbol,
    levels: () => {
      const c = posFor(symbol, category);
      if (!c) return { sl: o.stopLoss, tp: o.takeProfit, inv: o.invalidation };
      return trading()
        ? { entry: c.entryPrice, sl: c.stopLoss || o.stopLoss, tp: c.takeProfit || o.takeProfit, inv: o.invalidation, liq: c.liqPrice }
        : { entry: c.entryPrice, sl: o.stopLoss, slAuto: c.stopLoss, tp: o.takeProfit, tpAuto: c.takeProfit, inv: o.invalidation, liq: c.liqPrice };
    },
    orders: () => S.orders.filter((x) => x.symbol === symbol && x.category === category),
    executions: (from) => api(`/api/executions?symbol=${encodeURIComponent(symbol)}&category=${category}&account=${encodeURIComponent(S.account)}&from=${Math.floor(from)}`),
    onLevel: async (f, v) => {
      saveLevel(f, v);
      const c = posFor(symbol, category);
      if (!c || !trading() || (f !== 'stopLoss' && f !== 'takeProfit')) return;
      const name = f === 'stopLoss' ? 'Stop loss' : 'Take profit';
      if (!confirm(`Ustawić ${name} na Bybit na ${fmtPrice(v)}?\n\n${symbol} ${c.side} ${fmtQty(c.size)} @ ${fmtPrice(c.entryPrice)}`)) return;
      try { await api('/api/trade/tpsl', { method: 'POST', body: accBody({ category, symbol, positionIdx: c.positionIdx, [f]: v }) }); toast(`✓ ${name} ustawiony na Bybit`, fmtPrice(v), 'ok'); }
      catch (e) { toast('Bybit odrzucił zmianę', e.message, 'err', 9000); }
    },
    onOrderMove: async (od, price) => {
      if (!trading()) { toast('Przesuwanie zleceń jest wyłączone', 'Włącz „Zarządzanie z wykresu” w Ustawieniach.', 'err'); return; }
      if (!confirm(`Przesunąć zlecenie ${od.side} ${fmtQty(od.qty)} na ${fmtPrice(price)}?`)) return;
      try { await api('/api/trade/amend', { method: 'POST', body: accBody({ category, symbol, orderId: od.id, ...(od.trigger ? { triggerPrice: price } : { price }) }) }); toast('✓ Zlecenie przesunięte', fmtPrice(price), 'ok'); }
      catch (e) { toast('Bybit odrzucił zmianę', e.message, 'err', 9000); }
    },
    onDrawings, onSnapshot,
    title: () => `${symbol} · ${fmtDate(Date.now())}`,
  };
}
const orderBoxes = new Set();
function registerOrderBox(el, symbol, category) {
  const entry = { el, symbol, category };
  orderBoxes.add(entry);
  drawOrderBox(entry);
  return () => orderBoxes.delete(entry);
}
function redrawOrderBoxes() { for (const b of [...orderBoxes]) { if (!b.el.isConnected) orderBoxes.delete(b); else drawOrderBox(b); } }
function drawOrderBox({ el, symbol, category }) {
  const trading = !!S.settings.tradingEnabled;
  const list = S.orders.filter((x) => x.symbol === symbol && x.category === category);
  const pos = posFor(symbol, category);
  el.className = 'orders-box';
  el.innerHTML = (list.length ? `<table class="tbl"><tbody>${list.map((o) => `<tr style="cursor:default">
      <td><span class="pill ${o.side === 'Buy' ? 'long' : 'short'}">${o.side}</span> <span class="muted">${o.trigger ? esc(o.stopType || 'Stop') : esc(o.type)}${o.reduceOnly ? ' · reduce' : ''}</span></td>
      <td class="r num">${fmtQty(o.qty)}</td><td class="r num">@ ${fmtPrice(o.trigger || o.price)}</td>
      <td class="r">${trading ? `<button class="btn sm ghost danger" data-cancel="${esc(o.id)}">Anuluj</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '') +
    `<div class="row" style="margin-top:6px">${pos && trading ? `<button class="btn sm danger" data-closepos>Zamknij pozycję (market)</button>` : ''}
      <span class="hint">${trading ? 'Przeciągnij linię SL/TP albo zlecenia na wykresie, żeby zmienić je na Bybit (z potwierdzeniem).' : 'Linie na wykresie zmieniają tylko dziennik. Żeby zmieniać SL/TP i zlecenia na Bybit z wykresu, włącz to w <a href="#/settings">Ustawieniach</a>.'}</span></div>`;
  el.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = async () => {
    if (!confirm('Anulować zlecenie na Bybit?')) return;
    try { await api('/api/trade/cancel', { method: 'POST', body: accBody({ category, symbol, orderId: b.dataset.cancel }) }); toast('✓ Zlecenie anulowane', '', 'ok'); } catch (e) { toast('Błąd', e.message, 'err', 8000); }
  });
  const cp = el.querySelector('[data-closepos]');
  if (cp) cp.onclick = async () => {
    const c = posFor(symbol, category);
    if (!c || !confirm(`Zamknąć CAŁĄ pozycję ${symbol} ${c.side} ${fmtQty(c.size)} po cenie rynkowej?`)) return;
    try { await api('/api/trade/close', { method: 'POST', body: accBody({ category, symbol, side: c.side, qty: c.size, positionIdx: c.positionIdx }) }); toast('✓ Wysłano zamknięcie pozycji', '', 'ok'); } catch (e) { toast('Błąd', e.message, 'err', 8000); }
  };
}

// ====================== widok: Wykres (dowolny symbol) ======================
let chartViewSym = null;
function updateChartPos() {
  const el = $('#chPos'); if (!el || !chartViewSym) return;
  const c = posFor(chartViewSym, 'linear');
  el.innerHTML = c ? `<span class="pill ${c.side.toLowerCase()}">${c.side} ${fmtQty(c.size)}</span> @ ${fmtPrice(c.entryPrice)} · uPnL <b class="num ${cls(c.unrealisedPnl)}">${fmtMoney(c.unrealisedPnl)}</b>` : '<span class="dim">brak otwartej pozycji</span>';
  $$('#chQuick button').forEach((b) => b.classList.toggle('on', b.dataset.s === chartViewSym));
}
async function renderChartView(el, arg) {
  const sym = String(arg || store.get('chartSym', '') || S.positions[0]?.symbol || 'BTCUSDT').toUpperCase().replace(/[^A-Z0-9]/g, '');
  chartViewSym = sym;
  store.set('chartSym', sym);
  const syms = [...new Set([...S.positions.map((p) => p.symbol), ...S.trades.slice().sort((a, b) => b.closedAt - a.closedAt).map((t) => t.symbol), 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'])].slice(0, 40);
  el.innerHTML = `<div class="row" style="margin-bottom:12px">
      <input type="text" id="chSym" list="chSyms" value="${esc(sym)}" style="width:150px;text-transform:uppercase" placeholder="np. BTCUSDT">
      <datalist id="chSyms">${syms.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="seg" id="chQuick">${[...new Set(S.positions.map((p) => p.symbol))].map((x) => `<button data-s="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <span id="chPos" style="margin-left:auto;font-size:13px"></span>
    </div>
    <div class="tp-grid"><div class="tp-left card" style="padding:12px"><div data-chart></div><div data-orders style="margin-top:8px"></div></div>
      <aside class="tp-side">${calcHTML()}
        <div><h4 style="margin-bottom:8px">Notatka do symbolu</h4><textarea id="chNote" rows="4" placeholder="Twoja analiza ${esc(sym)}: kluczowe poziomy, scenariusze, co musi się stać…"></textarea><span class="save-ind" id="chNoteInd"></span></div>
        <div class="hint">Poziomy SL / TP / Inwalidacja przeciągasz na wykresie. Rysunki zapisują się dla każdego symbolu osobno. Przycisk <b>TradingView ↗</b> otwiera ten symbol w Twoim koncie TradingView.</div>
      </aside></div>`;
  const go = (x) => { x = String(x || '').toUpperCase().trim(); if (x && x !== chartViewSym) location.hash = '#/chart/' + x; };
  $('#chSym').onchange = (e) => go(e.target.value);
  $('#chSym').onkeydown = (e) => { if (e.key === 'Enter') go(e.target.value); };
  $('#chQuick').onclick = (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.s); };
  updateChartPos();
  const layout = await api('/api/layouts/' + sym);
  if (chartViewSym !== sym || !el.isConnected) return;
  const saveLayout = (patch) => api('/api/layouts/' + sym, { method: 'PUT', body: patch });
  const chart = TradeChart(el.querySelector('[data-chart]'), Object.assign(layout, { id: 'chart_' + sym }), liveChartOpts({
    symbol: sym, category: 'linear', o: layout,
    saveLevel: (f, v) => { layout[f] = v; saveLayout({ [f]: v }); },
    onDrawings: (list) => saveLayout({ drawings: list }),
    onSnapshot: (file) => { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); },
  }));
  const ob = registerOrderBox(el.querySelector('[data-orders]'), sym, 'linear');
  bindCalc(el, () => { const c = posFor(sym, 'linear'); return { entry: c?.markPrice || c?.entryPrice || lastClose(sym), sl: layout.stopLoss || c?.stopLoss }; });
  const note = $('#chNote');
  note.value = layout.note || '';
  const saveNote = debounce(async () => { await saveLayout({ note: note.value }); $('#chNoteInd').textContent = '✓ Zapisano'; }, 500);
  note.oninput = () => { layout.note = note.value; $('#chNoteInd').textContent = 'Zapisywanie…'; saveNote(); };
  viewCleanup.push(() => { chart.destroy(); ob(); });
}

// ====================== widok: Teraz ======================
const normSym = (x) => { x = String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!x) return ''; return /(USDT|USDC|USD|PERP)$/.test(x) ? x : x + 'USDT'; };
function renderNow(el) {
  const acc = curAcc();
  const syms = [...new Set([...S.positions.map((p) => p.symbol), ...S.trades.slice().sort((a, b) => b.closedAt - a.closedAt).map((t) => t.symbol), 'BTCUSDT', 'ETHUSDT', 'SOLUSDT'])].slice(0, 30);
  el.innerHTML = `<div class="now-bar">
      <div class="sym-open"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>
        <input type="text" id="symOpen" list="symOpenList" placeholder="Otwórz wykres: wpisz symbol (np. sol) i Enter"><datalist id="symOpenList">${syms.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
      <span class="muted" style="font-size:12px">albo <span class="kbd">Ctrl</span> + <span class="kbd">K</span></span>
    </div>
    ${acc?.eval ? '<div id="evalBox" data-compact="1" style="margin-bottom:6px"></div>' : ''}
    <div class="section-title">Otwarte pozycje</div>
    <div id="liveWrap"></div>`;
  $('#symOpen').onkeydown = (e) => { if (e.key === 'Enter' && normSym(e.target.value)) location.hash = '#/chart/' + normSym(e.target.value); };
  $('#symOpen').onchange = (e) => { if (syms.includes(e.target.value)) location.hash = '#/chart/' + e.target.value; };
  updateEvalLive();
  renderLive($('#liveWrap'));
}

// ====================== widok: Wyniki ======================
function renderResults(el) {
  const acc = curAcc();
  if (acc?.eval) {
    const ev = document.createElement('div'); el.appendChild(ev);
    renderEval(ev);
    const t = document.createElement('div'); t.className = 'section-title'; t.textContent = 'Statystyki konta'; el.appendChild(t);
  }
  const dash = document.createElement('div'); el.appendChild(dash);
  renderDashboard(dash);
  if (!S.trades.length) return;
  const det = document.createElement('details');
  det.className = 'stats-more';
  det.open = store.get('statsOpen', false);
  det.innerHTML = '<summary class="section-title">Szczegółowe statystyki – setupy, błędy, godziny, dni <span class="chev">▾</span></summary><div></div>';
  el.appendChild(det);
  const box = det.lastElementChild;
  const fill = () => { if (det.open && !box.childElementCount) { renderStats(box); const h = box.firstElementChild; if (h?.classList.contains('row')) h.remove(); } };
  det.ontoggle = () => { store.set('statsOpen', det.open); fill(); };
  fill();
}

// ====================== kalkulator wielkości pozycji ======================
function defaultRisk() {
  const acc = curAcc();
  if (acc?.eval) return +((Number(acc.eval.size) || 0) * (acc.eval.riskPct || 0.5) / 100).toFixed(2);
  return Number(store.get('riskUsd', 50)) || 50;
}
const lastCloseCache = {};
function lastClose(sym) { return lastCloseCache[sym] || 0; }
function calcHTML() {
  return `<div class="calc" data-calc>
    <div class="row" style="justify-content:space-between;margin-bottom:8px"><h4>Kalkulator pozycji</h4><button type="button" class="btn sm ghost" data-creset title="Weź cenę i SL z wykresu">↺ z wykresu</button></div>
    <div class="grid g3">
      <label class="f">Ryzyko $<input type="number" step="any" data-c="risk"></label>
      <label class="f">Wejście<input type="number" step="any" data-c="entry"></label>
      <label class="f">Stop loss<input type="number" step="any" data-c="sl"></label>
    </div>
    <div class="calc-out" data-cout></div>
  </div>`;
}
function bindCalc(root, getDefaults) {
  const box = root.querySelector('[data-calc]');
  if (!box) return;
  const q = (k) => box.querySelector(`[data-c="${k}"]`);
  const out = box.querySelector('[data-cout]');
  const touched = new Set();
  q('risk').value = defaultRisk();
  const fmtQ = (v) => (v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
  function calc() {
    const risk = Number(q('risk').value), e = Number(q('entry').value), sl = Number(q('sl').value);
    if (!(risk > 0 && e > 0 && sl > 0) || e === sl) { out.innerHTML = '<span class="big">Ustaw SL (przeciągnij linię na wykresie albo wpisz) i ryzyko $</span>'; return; }
    const dist = Math.abs(e - sl), qty = risk / dist, notional = qty * e, long = sl < e;
    const tp = (k) => fmtPrice(long ? e + dist * k : e - dist * k);
    out.innerHTML = `<div class="big">${long ? '<span class="pill long">Long</span>' : '<span class="pill short">Short</span>'} Ilość <b data-qty>${fmtQ(qty)}</b><button type="button" class="btn sm ghost" data-copy title="Kopiuj ilość">⧉</button></div>
      <span>Wartość pozycji <b>${fmtMoney(notional, false)}</b></span><span>Do SL <b>${fmtPct((dist / e) * 100, 2)}</b></span>
      <span>Margin przy 10x <b>${fmtMoney(notional / 10, false)}</b></span><span>Margin przy 20x <b>${fmtMoney(notional / 20, false)}</b></span>
      <span>TP 2R <b>${tp(2)}</b></span><span>TP 3R <b>${tp(3)}</b></span>`;
    out.querySelector('[data-copy]').onclick = async () => { try { await navigator.clipboard.writeText(fmtQ(qty)); toast('Skopiowano ilość', fmtQ(qty), 'ok', 1800); } catch {} };
  }
  function fill() {
    const d = getDefaults() || {};
    for (const k of ['entry', 'sl']) if (!touched.has(k) && document.activeElement !== q(k) && d[k]) q(k).value = +(+d[k]).toPrecision(8);
    calc();
  }
  for (const k of ['risk', 'entry', 'sl']) q(k).addEventListener('input', () => { touched.add(k); if (k === 'risk') store.set('riskUsd', q('risk').value); calc(); });
  box.querySelector('[data-creset]').onclick = () => { touched.delete('entry'); touched.delete('sl'); fill(); };
  const t = setInterval(() => { if (!box.isConnected) return clearInterval(t); fill(); }, 800);
  fill();
}

// ====================== paleta komend (Ctrl+K) ======================
function paletteItems() {
  const items = [
    { ic: '◉', t: 'Teraz', s: 'eval, pozycje, wykres', k: '1', run: () => (location.hash = '#/now') },
    { ic: '☰', t: 'Dziennik', s: 'lista trejdów', k: '2', run: () => { store.set('journalMode', 'list'); location.hash = '#/journal'; if (currentView === 'journal') route(); } },
    { ic: '▦', t: 'Kalendarz', s: 'dziennik w widoku kalendarza', run: () => { store.set('journalMode', 'calendar'); location.hash = '#/journal'; if (currentView === 'journal') route(); } },
    { ic: '↗', t: 'Wyniki', s: 'statystyki i eval', k: '3', run: () => (location.hash = '#/results') },
    { ic: '+', t: 'Nowy trejd', s: 'dodaj ręcznie', k: 'N', run: () => manualTradeModal() },
    { ic: '⟳', t: 'Synchronizuj z Bybit', k: 'S', run: () => startSync(false) },
    { ic: '✎', t: 'Trejdy bez opisu', s: 'ostatnie do uzupełnienia', run: () => { Object.assign(S.filters, { result: 'nojournal', from: '', to: '' }); store.set('journalMode', 'list'); location.hash = '#/journal'; if (currentView === 'journal') route(); } },
    { ic: '◐', t: 'Zmień motyw (jasny / ciemny)', run: toggleTheme },
    { ic: '⬇', t: 'Pobierz backup', run: () => Backend.backup() },
    { ic: '▣', t: 'Nakładka backtestu', s: 'małe okno zawsze na wierzchu nad TradingView', k: 'B', run: () => openOverlay() },
    { ic: '⚙', t: 'Ustawienia', run: () => (location.hash = '#/settings') },
  ];
  for (const a of S.settings.accounts || []) if (a.id !== S.account) items.push({ ic: '⇄', t: `Przełącz konto: ${a.name}`, s: a.network === 'demo' ? 'demo' : 'live', run: () => switchAccount(a.id) });
  const syms = [...new Set([...S.positions.map((p) => p.symbol), ...S.trades.slice().sort((a, b) => b.closedAt - a.closedAt).map((t) => t.symbol)])].slice(0, 12);
  for (const x of syms) items.push({ ic: '📈', t: `Wykres ${x}`, s: S.positions.some((p) => p.symbol === x) ? 'otwarta pozycja' : '', run: () => (location.hash = '#/chart/' + x) });
  return items;
}
function openPalette() {
  if ($('.palette-ov')) return;
  const ov = document.createElement('div');
  ov.className = 'overlay palette-ov';
  ov.innerHTML = `<div class="palette"><input type="text" placeholder="Szukaj: widok, komenda albo symbol (np. sol)…" autocomplete="off"><ul></ul><div class="palette-foot"><span>↑↓ wybór</span><span>Enter otwórz</span><span>Esc zamknij</span></div></div>`;
  document.body.appendChild(ov);
  const inp = $('input', ov), ul = $('ul', ov);
  const all = paletteItems();
  let list = [], sel = 0;
  const close = () => ov.remove();
  const draw = () => {
    const qv = inp.value.trim().toLowerCase();
    list = all.filter((i) => !qv || (i.t + ' ' + (i.s || '')).toLowerCase().includes(qv));
    const sym = normSym(qv);
    if (qv && /^[a-z0-9]{2,15}$/i.test(qv) && !list.some((i) => i.t === 'Wykres ' + sym)) list.push({ ic: '📈', t: `Wykres ${sym}`, s: 'otwórz symbol', run: () => (location.hash = '#/chart/' + sym) });
    sel = Math.min(sel, Math.max(0, list.length - 1));
    ul.innerHTML = list.map((i, n) => `<li class="${n === sel ? 'sel' : ''}" data-n="${n}"><span class="ic">${i.ic}</span><span class="t">${esc(i.t)}</span>${i.s ? `<span style="font-size:12px">${esc(i.s)}</span>` : ''}${i.k ? `<span class="k kbd">${i.k}</span>` : ''}</li>`).join('') || '<li>Nic nie znaleziono</li>';
  };
  const go = (n) => { const i = list[n]; if (!i) return; close(); i.run(); };
  inp.oninput = () => { sel = 0; draw(); };
  inp.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(list.length - 1, sel + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') go(sel);
    else if (e.key === 'Escape') close();
  };
  ul.onclick = (e) => { const li = e.target.closest('li[data-n]'); if (li) go(Number(li.dataset.n)); };
  ov.onclick = (e) => { if (e.target === ov) close(); };
  draw();
  inp.focus();
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
  const tag = document.activeElement?.tagName;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || e.ctrlKey || e.metaKey || e.altKey || $('.overlay')) return;
  if (e.key === '/') { e.preventDefault(); openPalette(); }
  else if (e.key === '1') location.hash = '#/now';
  else if (e.key === '2') location.hash = '#/journal';
  else if (e.key === '3') location.hash = '#/results';
  else if (e.key === 'n' || e.key === 'N') manualTradeModal();
  else if (e.key === 'b' || e.key === 'B') openOverlay();
  else if (e.key === 's' || e.key === 'S') startSync(false);
});

// ====================== calendar ======================
function renderCalendar(el) {
  let ym = store.get('calMonth', null);
  const now = new Date();
  if (!ym) ym = [now.getFullYear(), now.getMonth()];
  const draw = () => {
    store.set('calMonth', ym);
    const [y, m] = ym;
    const first = new Date(y, m, 1);
    const startDow = (first.getDay() + 6) % 7;
    const start = new Date(y, m, 1 - startDow);
    const byDay = new Map();
    for (const t of S.trades) {
      const k = dayKey(t.closedAt);
      const o = byDay.get(k) || { pnl: 0, n: 0, w: 0 };
      o.pnl += net(t); o.n++; if (net(t) > 0) o.w++;
      byDay.set(k, o);
    }
    const monthTrades = S.trades.filter((t) => { const d = new Date(t.closedAt); return d.getFullYear() === y && d.getMonth() === m; });
    const ms = calcStats(monthTrades);
    const maxAbs = Math.max(1, ...[...byDay.entries()].filter(([k]) => k.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`)).map(([, v]) => Math.abs(v.pnl)));
    let cells = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'].map((d) => `<div class="dow">${d}</div>`).join('') + '<div class="dow wk-h">Tydzień</div>';
    const d = new Date(start);
    for (let w = 0; w < 6; w++) {
      let wk = 0, wn = 0;
      for (let i = 0; i < 7; i++) {
        const k = dayKey(d.getTime());
        const o = byDay.get(k);
        const inMonth = d.getMonth() === m;
        if (o && inMonth) { wk += o.pnl; wn += o.n; }
        const alpha = o ? 0.08 + 0.4 * Math.min(1, Math.abs(o.pnl) / maxAbs) : 0;
        const bg = o ? (o.pnl >= 0 ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`) : '';
        cells += `<div class="day ${inMonth ? '' : 'out'} ${k === dayKey(Date.now()) ? 'today' : ''}" data-day="${k}" style="${bg ? 'background:' + bg : ''}">
          <span class="d">${d.getDate()}</span>${o ? `<span class="p ${cls(o.pnl)}">${fmtMoney(o.pnl, true, Math.abs(o.pnl) >= 1000 ? 0 : 2)}</span><span class="n">${o.n} trejd${o.n === 1 ? '' : o.n < 5 ? 'y' : 'ów'} · ${Math.round((o.w / o.n) * 100)}%</span>` : ''}</div>`;
        d.setDate(d.getDate() + 1);
      }
      cells += `<div class="week">${wn ? `<span class="num ${cls(wk)}" style="font-weight:650">${fmtMoney(wk)}</span><span class="muted" style="font-size:11px">${wn} trejdów</span>` : '<span class="dim">—</span>'}</div>`;
      if (d.getMonth() !== m && w >= 3) break;
    }
    el.innerHTML = `<div class="row" style="margin-bottom:14px">
        <button class="btn" data-mv="-1">‹</button>
        <h2 style="margin:0;min-width:190px;text-align:center;font-size:18px;text-transform:capitalize">${first.toLocaleDateString('pl-PL', { month: 'long', year: 'numeric' })}</h2>
        <button class="btn" data-mv="1">›</button><button class="btn ghost sm" data-mv="0">Dziś</button>
        <span style="margin-left:auto" class="row">
          <span class="muted">Miesiąc:</span> <b class="num ${cls(ms.total)}">${fmtMoney(ms.total)}</b>
          <span class="muted">· ${ms.n} trejdów · WR ${fmtPct(ms.winRate, 0)} · dni ${ms.greenDays}/${ms.greenDays + ms.redDays}</span>
        </span>
      </div><div class="cal">${cells}</div>`;
    el.querySelectorAll('[data-mv]').forEach((b) => b.onclick = () => {
      const v = Number(b.dataset.mv);
      if (v === 0) ym = [now.getFullYear(), now.getMonth()];
      else { const nd = new Date(ym[0], ym[1] + v, 1); ym = [nd.getFullYear(), nd.getMonth()]; }
      draw();
    });
    el.querySelectorAll('[data-day]').forEach((c) => c.onclick = () => {
      if (!byDay.has(c.dataset.day)) return;
      Object.assign(S.filters, { q: '', side: '', result: '', setup: '', tag: '', source: '', from: c.dataset.day, to: c.dataset.day });
      store.set('journalMode', 'list');
      if (currentView === 'journal') route(); else location.hash = '#/journal';
    });
  };
  draw();
}

// ====================== stats ======================
function breakdownTable(title, rows, opts = {}) {
  if (!rows.length) return `<div class="card"><h3>${title}</h3><div class="muted">Brak danych</div></div>`;
  const maxAbs = Math.max(1e-9, ...rows.map((r) => Math.abs(r.total)));
  return `<div class="card"><h3>${title}${opts.hint ? `<span class="right muted" style="font-size:11px">${opts.hint}</span>` : ''}</h3><div class="tbl-wrap"><table class="tbl bd"><thead><tr><th></th><th class="r">Trejdy</th><th class="r">Win%</th><th class="r">Śr.</th><th class="r">Śr. R</th><th class="r">Net PnL</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr style="cursor:default"><td class="sym">${esc(r.label ?? r.key)}</td><td class="r muted">${r.n}</td><td class="r">${fmtPct(r.winRate, 0)}</td><td class="r num ${cls(r.avg)}">${fmtMoney(r.avg)}</td><td class="r num ${cls(r.avgR)}">${r.avgR === null ? '—' : fmtNum(r.avgR)}</td><td class="r num ${cls(r.total)}"><b>${fmtMoney(r.total)}</b></td>
    <td class="barcell"><span class="bar" style="width:${(Math.abs(r.total) / maxAbs) * 100}%;background:${r.total >= 0 ? 'var(--green)' : 'var(--red)'}"></span></td></tr>`).join('')}
  </tbody></table></div></div>`;
}

function renderStats(el) {
  const head = document.createElement('div');
  head.className = 'row'; head.style.marginBottom = '14px';
  head.appendChild(periodSeg(() => route()));
  el.appendChild(head);
  const trades = S.trades.filter((t) => inPeriod(t));
  if (!trades.length) { el.insertAdjacentHTML('beforeend', '<div class="card empty">Brak trejdów w wybranym okresie</div>'); return; }
  const st = calcStats(trades);
  const longs = calcStats(trades.filter((t) => t.side === 'Long')), shorts = calcStats(trades.filter((t) => t.side === 'Short'));
  const dows = ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Nd'];
  const holdBucket = (t) => {
    if (!t.openedAt) return null;
    const m = (t.closedAt - t.openedAt) / 60000;
    return m < 5 ? '1| < 5 min' : m < 30 ? '2| 5–30 min' : m < 120 ? '3| 30 min – 2 h' : m < 480 ? '4| 2–8 h' : m < 1440 ? '5| 8–24 h' : m < 4320 ? '6| 1–3 dni' : '7| > 3 dni';
  };
  const sortKey = (rows) => rows.sort((a, b) => String(a.key).localeCompare(String(b.key), 'pl', { numeric: true })).map((r) => ({ ...r, label: String(r.key).replace(/^\d+\| /, '') }));
  const byTotal = (rows) => rows.sort((a, b) => b.total - a.total);
  const mistakesRows = byTotal(groupStats(trades, (t) => t.mistakes || []));
  const noMistake = calcStats(trades.filter((t) => !(t.mistakes || []).length));

  el.insertAdjacentHTML('beforeend', `<div class="kpis">
    ${kpi('Net PnL', fmtMoney(st.total), `${st.n} trejdów`, cls(st.total))}
    ${kpi('Zysk brutto / strata', `<span class="pos">${fmtMoney(st.grossWin, false, 0)}</span> / <span class="neg">${fmtMoney(st.grossLoss, false, 0)}</span>`)}
    ${kpi('Najlepszy / najgorszy', `<span class="pos">${fmtMoney(st.best, true, 0)}</span> / <span class="neg">${fmtMoney(st.worst, true, 0)}</span>`)}
    ${kpi('Najlepszy / najgorszy dzień', `<span class="pos">${fmtMoney(st.bestDay, true, 0)}</span> / <span class="neg">${fmtMoney(st.worstDay, true, 0)}</span>`)}
    ${kpi('Śr. czas trwania', st.avgHold ? fmtDur(st.avgHold) : '—')}
    ${kpi('Opłaty + funding', fmtMoney(-Math.abs(st.fees) - st.funding), st.total ? fmtPct((Math.abs(st.fees) / Math.max(1, Math.abs(st.grossWin))) * 100) + ' zysku brutto' : '', 'neg')}
    ${kpi('Long', fmtMoney(longs.total), `${longs.n} · WR ${fmtPct(longs.winRate, 0)}`, cls(longs.total))}
    ${kpi('Short', fmtMoney(shorts.total), `${shorts.n} · WR ${fmtPct(shorts.winRate, 0)}`, cls(shorts.total))}
  </div>
  <div class="card" style="margin-bottom:14px"><h3>Rozkład wyników (PnL na trejd)</h3><div id="histo"></div></div>
  <div class="grid g2">
    ${breakdownTable('Symbole', byTotal(groupStats(trades, (t) => t.symbol)).slice(0, 20))}
    ${breakdownTable('Setupy', byTotal(groupStats(trades, (t) => t.setup || '(brak setupu)')))}
    ${breakdownTable('💸 Koszt błędów', mistakesRows, { hint: `bez błędów: ${noMistake.n} trejdów, ${fmtMoney(noMistake.total)}` })}
    ${breakdownTable('Emocje', byTotal(groupStats(trades, (t) => t.emotions || [])))}
    ${breakdownTable('Tagi', byTotal(groupStats(trades, (t) => t.tags || [])))}
    ${breakdownTable('Dzień tygodnia', sortKey(groupStats(trades, (t) => { const d = (new Date(t.closedAt).getDay() + 6) % 7; return `${d}| ${dows[d]}`; })))}
    ${breakdownTable('Godzina otwarcia', sortKey(groupStats(trades, (t) => t.openedAt ? `${String(new Date(t.openedAt).getHours()).padStart(2, '0')}| ${String(new Date(t.openedAt).getHours()).padStart(2, '0')}:00` : null)))}
    ${breakdownTable('Czas trzymania', sortKey(groupStats(trades, holdBucket)))}
    ${breakdownTable('Ocena wykonania', sortKey(groupStats(trades, (t) => t.rating ? `${t.rating}| ${'★'.repeat(t.rating)}` : null)))}
    ${breakdownTable('Zgodność z planem', groupStats(trades, (t) => ({ yes: 'Tak', partial: 'Częściowo', no: 'Nie' })[t.followedPlan]))}
  </div>`);

  // histogram
  const vals = trades.map(net);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const bins = 24;
  const w = (hi - lo) / bins || 1;
  const counts = new Array(bins).fill(0);
  for (const v of vals) counts[Math.min(bins - 1, Math.floor((v - lo) / w))]++;
  const mx = Math.max(...counts);
  $('#histo').innerHTML = `<div style="display:flex;align-items:flex-end;gap:3px;height:140px">${counts.map((c, i) => {
    const mid = lo + w * (i + 0.5);
    return `<div title="${fmtMoney(lo + w * i, true, 0)} … ${fmtMoney(lo + w * (i + 1), true, 0)}: ${c}" style="flex:1;height:${(c / mx) * 100}%;min-height:${c ? 2 : 0}px;border-radius:3px 3px 0 0;background:${mid >= 0 ? 'var(--green)' : 'var(--red)'};opacity:.8"></div>`;
  }).join('')}</div><div class="row muted" style="justify-content:space-between;font-size:11px;margin-top:4px"><span>${fmtMoney(lo)}</span><span>0</span><span>${fmtMoney(hi)}</span></div>`;
}

// ====================== settings ======================
function renderSettings(el) {
  const s = S.settings;
  const listEditor = (field, title) => `<div class="f"><span class="muted" style="font-size:12px">${title}</span><div class="list-edit" data-list="${field}">${(s[field] || []).map((x) => `<span class="chip on" data-item="${esc(x)}">${esc(x)} <span class="x">×</span></span>`).join('')}<input type="text" placeholder="+ dodaj (Enter)" style="width:150px;padding:3px 8px;border-radius:20px"></div></div>`;
  el.innerHTML = `<div class="grid g2" style="align-items:start">
    <div>
      <div class="card settings-section"><h3>Konta Bybit <button class="btn sm primary right" id="addAcc">+ Dodaj konto</button></h3>
        <div class="acc-list">${(s.accounts || []).map((a) => `<div class="acc-item">
          <div><b>${esc(a.name)}</b> ${a.eval ? '<span class="pill tag">Eval</span>' : ''} <span class="pill tag">${a.kind === 'backtest' ? 'z nakładki' : esc(NETWORK_NAMES[a.network] || a.network)}</span><br>
            <span class="muted" style="font-size:12px">${a.kind === 'backtest' ? 'bez klucza – trejdy z backtestu' : a.hasKeys ? `klucz ${esc(a.apiKeyMasked)}` : '<span class="neg">brak klucza</span>'} · ${S.allTrades.filter((t) => accId(t) === a.id).length} trejdów</span>
            <div class="hint" data-testres="${esc(a.id)}"></div></div>
          <div class="row" style="gap:6px;justify-content:flex-end"><button class="btn sm" data-acctest="${esc(a.id)}">Test</button><button class="btn sm" data-accedit="${esc(a.id)}">Edytuj</button></div>
        </div>`).join('') || '<div class="muted">Brak kont – dodaj pierwsze konto Bybit.</div>'}</div>
        <div class="hint" style="margin-top:10px">Każde konto ma <b>własny klucz</b>: klucz z konta live nie działa na demo i odwrotnie. Klucz demo tworzysz po przełączeniu Bybit w tryb <b>Demo Trading</b>. Klucze zostają tylko w tej przeglądarce. <b>Nigdy nie wysyłaj ich nikomu</b>, także na czacie.</div>
      </div>
      <div class="card settings-section"><h3>Proxy do historii trejdów <span class="right" id="proxyState"></span></h3>
        <div class="grid" style="gap:12px">
          <div class="hint">Pozycje na żywo działają od razu. Żeby <b>pobrać historię trejdów</b>, przeglądarka potrzebuje pośrednika: Bybit blokuje zapytania REST ze stron (CORS). Jeśli ta aplikacja działa na Cloudflare (instrukcja w README), proxy jest już wbudowane i pole poniżej zostaw puste.</div>
          <label class="f">Adres proxy (opcjonalnie)<input type="text" id="proxyUrl" value="${esc(s.proxyUrl || '')}" placeholder="https://bybit-proxy.twoja-nazwa.workers.dev"></label>
          <div class="row"><button class="btn primary" id="saveProxy">Zapisz</button><button class="btn" id="testProxy">Testuj połączenie</button><button class="btn ghost" id="copyWorker">📋 Kopiuj kod proxy</button></div>
          <div id="proxyRes" class="hint"></div>
          <details><summary style="cursor:pointer;font-weight:600">Jak założyć własne proxy (darmowe, ok. 3 min, z Chromebooka)</summary>
            <ol class="hint" style="padding-left:18px;margin:8px 0 0">
              <li>Wejdź na <a href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noopener">dash.cloudflare.com</a> i załóż darmowe konto.</li>
              <li><b>Compute (Workers)</b> → <b>Workers & Pages</b> → <b>Create</b> → <b>Start with Hello World</b>, nazwij np. <code>bybit-proxy</code> → <b>Deploy</b>.</li>
              <li>Kliknij <b>Edit code</b>, usuń wszystko i wklej kod z przycisku <b>📋 Kopiuj kod proxy</b> → <b>Deploy</b>.</li>
              <li>Skopiuj adres workera (<code>https://bybit-proxy.…workers.dev</code>), wklej go wyżej i kliknij <b>Zapisz</b>.</li>
            </ol>
            <div class="hint" style="margin-top:6px">Proxy tylko przekazuje zapytania do Bybit. Nic nie zapisuje, a klucza nie zna, bo przeglądarka podpisuje zapytania sama.</div>
          </details>
        </div>
      </div>
      <div class="card settings-section"><h3>Zarządzanie z wykresu</h3>
        <div class="grid" style="gap:10px">
          <label class="toggle"><input type="checkbox" id="tradingEnabled" ${s.tradingEnabled ? 'checked' : ''}> Zmieniaj SL/TP i zlecenia na Bybit z wykresu</label>
          <div class="hint">Gdy włączone, przeciągnięcie linii SL/TP albo zlecenia na wykresie (po potwierdzeniu) zmienia je na Bybit. Do tego dochodzi anulowanie zleceń i zamknięcie pozycji. Wymaga klucza <b>„Odczyt i zapis”</b> (Kontrakt: Zlecenia + Pozycje). Do konta CFT zrób <b>osobny</b> klucz – nie zmieniaj tego, który podałeś CFT. Otwierać nowych pozycji stąd nie można.</div>
        </div>
      </div>
      <div class="card settings-section"><h3>Automatyzacja</h3>
        <div class="grid" style="gap:12px">
          <label class="toggle"><input type="checkbox" id="liveTracking" ${s.liveTracking ? 'checked' : ''}> Śledź pozycje na żywo (WebSocket)</label>
          <label class="toggle"><input type="checkbox" id="mergePartials" ${s.mergePartials ? 'checked' : ''}> Łącz częściowe zamknięcia w jeden trejd</label>
          <label class="toggle"><input type="checkbox" id="notifications" ${s.notifications ? 'checked' : ''}> Powiadomienia w przeglądarce o zamknięciu pozycji</label>
          <div class="grid g2">
            <label class="f">Auto-sync co (minut, 0 = wył.)<input type="number" id="autoSyncMinutes" min="0" value="${s.autoSyncMinutes}"></label>
            <label class="f">Historia przy pełnym imporcie (dni, max 730)<input type="number" id="historyDays" min="1" max="730" value="${s.historyDays}"></label>
          </div>
          <div class="row"><button class="btn primary" id="saveAuto">Zapisz</button>
            <button class="btn" id="fullSync">⟲ Pełny import historii</button>
            <button class="btn ghost" id="recompute" title="Przelicz czasy otwarcia i opłaty z zapisanych egzekucji">Przelicz czasy otwarcia</button></div>
          <div class="hint">Synchronizacja pobiera <b>zamknięte pozycje</b> (closed PnL) i <b>egzekucje</b>, z których wyliczany jest czas otwarcia, opłaty i funding. Po zamknięciu pozycji (wykrytym przez WebSocket) sync uruchamia się sam. Notatki, SL i screeny dodane do otwartej pozycji automatycznie trafiają do trejdu.</div>
        </div>
      </div>
    </div>
    <div>
      <div class="card settings-section"><h3>Konto</h3>
        <div class="grid g2">
          <label class="f">Kapitał startowy (do % zwrotu)<input type="number" step="any" id="startBalance" value="${s.startBalance || ''}"></label>
          <label class="f">Waluta<input type="text" id="currency" value="${esc(s.currency || 'USDT')}"></label>
        </div>
        <div class="row" style="margin-top:12px"><button class="btn primary" id="saveAcc">Zapisz</button></div>
      </div>
      <div class="card settings-section"><h3>Wygląd i skróty</h3>
        <div class="row"><button class="btn" onclick="toggleTheme()">◐ Przełącz motyw jasny / ciemny</button></div>
        <div class="hint" style="margin-top:10px"><span class="kbd">Ctrl</span>+<span class="kbd">K</span> lub <span class="kbd">/</span> wyszukiwarka i komendy · <span class="kbd">1</span> Teraz · <span class="kbd">2</span> Dziennik · <span class="kbd">3</span> Wyniki · <span class="kbd">B</span> nakładka backtestu · <span class="kbd">N</span> nowy trejd · <span class="kbd">S</span> sync · w wykresie <span class="kbd">Del</span> usuwa rysunek, <span class="kbd">Esc</span> anuluje narzędzie</div>
      </div>
      <div class="card settings-section"><h3>Listy w dzienniku</h3>
        <div class="grid" style="gap:14px">${listEditor('setups', 'Setupy')}${listEditor('mistakes', 'Błędy')}${listEditor('emotions', 'Emocje')}</div>
      </div>
      <div class="card settings-section"><h3>Dane</h3>
        <div class="row">
          <button class="btn" onclick="Backend.exportCsv()">⬇ Eksport CSV</button>
          <button class="btn" id="backupBtn">⬇ Backup (z zdjęciami)</button>
          <label class="btn">⬆ Przywróć backup<input type="file" accept=".json" id="restore" hidden></label>
        </div>
        <div class="hint" style="margin-top:10px">Trejdy, notatki i zdjęcia są zapisane <b>w tej przeglądarce</b> na Twoim urządzeniu. Rób co jakiś czas backup (plik .json, np. na Dysk Google), bo wyczyszczenie danych przeglądarki je usunie. Backup przywrócisz też na innym komputerze.<br>Trejdów w bazie: <b>${S.trades.length}</b> · ostatni backup: <b>${Backend.lastBackup ? fmtDate(Backend.lastBackup) : 'nigdy'}</b></div>
        <div class="row" style="margin-top:10px">${Backend.hasDemo ? '<button class="btn danger" id="demoBtn">Usuń dane demo</button>' : '<button class="btn ghost" id="demoBtn">Wczytaj dane demo (podgląd)</button>'}</div>
      </div>
    </div>
  </div>`;

  const saveSettings = async (patch, msg = 'Zapisano ustawienia') => {
    try { S.settings = await api('/api/settings', { method: 'PUT', body: patch }); toast(msg, '', 'ok', 2000); updateTopbar(); return true; } catch (e) { toast('Błąd', e.message, 'err'); return false; }
  };
  $('#addAcc').onclick = () => accountModal();
  $$('[data-accedit]').forEach((x) => x.onclick = () => accountModal((S.settings.accounts || []).find((a) => a.id === x.dataset.accedit)));
  $$('[data-acctest]').forEach((x) => x.onclick = async () => {
    const out = $(`[data-testres="${CSS.escape(x.dataset.acctest)}"]`);
    out.innerHTML = 'Testowanie…';
    try {
      const r = await api('/api/bybit/test', { method: 'POST', body: { accountId: x.dataset.acctest } });
      out.innerHTML = `<span class="pos">✓ Połączono</span> · UID ${esc(r.uid)} · ${r.readOnly ? 'tylko odczyt' : '<b>odczyt i zapis</b>'}${r.equity !== null ? ` · equity ${fmtMoney(r.equity, false)}` : ''}`;
    } catch (e) { out.innerHTML = `<span class="neg">✗ ${esc(e.message)}</span>`; }
  });
  const proxyState = () => { $('#proxyState').innerHTML = S.settings.transport ? `<span class="pos">✓ ${esc(S.settings.transport)}</span>` : '<span class="dim">nie sprawdzono</span>'; };
  proxyState();
  $('#saveProxy').onclick = async () => { if (await saveSettings({ proxyUrl: $('#proxyUrl').value })) $('#testProxy').click(); };
  $('#testProxy').onclick = async () => {
    const out = $('#proxyRes');
    out.innerHTML = 'Sprawdzanie…';
    try { const r = await api('/api/proxy/test', { method: 'POST' }); S.settings.transport = r.transport; proxyState(); out.innerHTML = `<span class="pos">✓ Bybit REST działa (${esc(r.transport)})</span>${S.settings.hasKeys ? '' : ' · teraz dodaj klucz API'}`; }
    catch (e) { S.settings.transport = null; proxyState(); out.innerHTML = `<span class="neg">✗ ${esc(e.message)}</span>`; }
  };
  $('#copyWorker').onclick = async () => {
    try { const code = await (await fetch('proxy-worker.js', { cache: 'no-store' })).text(); await navigator.clipboard.writeText(code); toast('Skopiowano kod proxy', 'Wklej go w edytorze Cloudflare Workers', 'ok'); }
    catch (e) { window.open('proxy-worker.js', '_blank'); }
  };
  $('#backupBtn').onclick = async (e) => { e.target.disabled = true; try { await Backend.backup(); toast('Backup pobrany', '', 'ok'); } finally { e.target.disabled = false; } };
  $('#demoBtn').onclick = async () => { Backend.hasDemo ? Backend.clearDemo() : Backend.loadDemo(); await loadTrades(); route(); toast(Backend.hasDemo ? 'Wczytano dane demo' : 'Usunięto dane demo', '', 'ok'); };
  $('#saveAuto').onclick = () => saveSettings({ liveTracking: $('#liveTracking').checked, mergePartials: $('#mergePartials').checked, notifications: $('#notifications').checked, autoSyncMinutes: Number($('#autoSyncMinutes').value), historyDays: Number($('#historyDays').value) });
  $('#tradingEnabled').onchange = async (e) => {
    if (e.target.checked && !confirm('Włączyć zmienianie SL/TP i zleceń na Bybit z wykresu? Każda zmiana i tak wymaga potwierdzenia.')) { e.target.checked = false; return; }
    await saveSettings({ tradingEnabled: e.target.checked }, e.target.checked ? 'Włączono zarządzanie z wykresu' : 'Wyłączono zarządzanie z wykresu');
  };
  $('#notifications').onchange = (e) => { if (e.target.checked && 'Notification' in window) Notification.requestPermission(); };
  $('#fullSync').onclick = () => startSync(true);
  $('#recompute').onclick = async () => { const r = await api('/api/recompute', { method: 'POST' }); toast('Przeliczono', `${r.updated} trejdów zaktualizowanych`, 'ok'); await loadTrades(); };
  $('#saveAcc').onclick = () => saveSettings({ startBalance: Number($('#startBalance').value) || 0, currency: $('#currency').value });
  $$('[data-list]').forEach((box) => {
    const field = box.dataset.list;
    box.querySelectorAll('[data-item]').forEach((c) => c.onclick = async () => { await saveSettings({ [field]: S.settings[field].filter((x) => x !== c.dataset.item) }); route(); });
    const inp = box.querySelector('input');
    inp.onkeydown = async (e) => { if (e.key === 'Enter' && inp.value.trim()) { await saveSettings({ [field]: [...new Set([...(S.settings[field] || []), inp.value.trim()])] }); route(); } };
  });
  $('#restore').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const r = await api('/api/restore', { method: 'POST', body: await f.text() }); toast('Przywrócono', `Dodano ${r.added} trejdów`, 'ok'); await loadTrades(); } catch (err) { toast('Błąd', err.message, 'err'); }
  };
}

// ====================== konto: dodawanie / edycja (z ustawieniami evala) ======================
const NETWORK_NAMES = { mainnet: 'Live', bytick: 'Live (bytick)', demo: 'Demo', testnet: 'Testnet', custom: 'Własny URL' };
const EVAL_PRESETS = {
  cftTurbo: { label: 'Crypto Fund Trader – 1 Step Turbo (9% / 3% / 3%)', target: 9, daily: 3, max: 3, maxType: 'static', dailyBasis: 'initial', reset: '00:05', split: 80, minDays: 7 },
  cft1pro: { label: 'Crypto Fund Trader – 1 Step Pro (12% / 3% / 5%)', target: 12, daily: 3, max: 5, maxType: 'static', dailyBasis: 'initial', reset: '00:05', split: 80, minDays: 7 },
  cftClassic: { label: 'Crypto Fund Trader – 1 Step Classic (10% / 3% / 6%)', target: 10, daily: 3, max: 6, maxType: 'static', dailyBasis: 'initial', reset: '00:05', split: 80, minDays: 7 },
  custom: { label: 'Własne zasady', target: 10, daily: 5, max: 10, maxType: 'static', dailyBasis: 'initial', reset: '00:00', split: 80, minDays: 0 },
};
function accountModal(acc) {
  const a = acc || { name: '', network: 'mainnet', categories: ['linear'], eval: null };
  const ev = a.eval || { preset: 'cftTurbo', size: 5000, ...EVAL_PRESETS.cftTurbo, startDate: Date.now(), riskPct: 0.5 };
  const ov = document.createElement('div');
  ov.className = 'overlay'; ov.style.justifyContent = 'center';
  ov.innerHTML = `<div class="modal"><h2>${acc ? 'Edytuj konto' : 'Nowe konto Bybit'}</h2>
    <form class="grid" style="gap:12px">
      <div class="grid g2">
        <label class="f">Nazwa<input type="text" name="name" required value="${esc(a.name)}" placeholder="np. CFT Eval 5k"></label>
        <label class="f">Sieć<select name="network">${Object.entries(NETWORK_NAMES).map(([k, l]) => `<option value="${k}" ${a.network === k ? 'selected' : ''}>${k === 'demo' ? 'Demo trading (np. eval CFT)' : l}</option>`).join('')}</select></label>
      </div>
      <label class="f">API Key ${a.hasKeys ? `<span class="pos">✓ zapisany (${esc(a.apiKeyMasked)})</span>` : ''}<input type="text" name="apiKey" autocomplete="off" placeholder="${a.hasKeys ? 'zostaw puste, aby nie zmieniać' : 'API Key'}"></label>
      <label class="f">API Secret<input type="password" name="apiSecret" autocomplete="new-password" placeholder="${a.hasKeys ? '••••••••' : 'API Secret'}"></label>
      <label class="f" data-custom style="${a.network === 'custom' ? '' : 'display:none'}">Własny URL REST<input type="text" name="customRestUrl" value="${esc(a.customRestUrl || '')}"></label>
      <label class="toggle"><input type="checkbox" name="isEval" ${a.eval ? 'checked' : ''}> To konto to <b>eval / challenge</b> (pokaż postęp i limity)</label>
      <div class="grid eval-cfg" data-evalcfg style="gap:12px;${a.eval ? '' : 'display:none'}">
        <div class="grid g2">
          <label class="f">Zasady<select name="preset">${Object.entries(EVAL_PRESETS).map(([k, p]) => `<option value="${k}" ${ev.preset === k ? 'selected' : ''}>${p.label}</option>`).join('')}</select></label>
          <label class="f">Wielkość konta ($)<input type="number" step="any" name="size" value="${ev.size}"></label>
        </div>
        <div class="grid g3">
          <label class="f">Cel zysku %<input type="number" step="any" name="target" value="${ev.target}"></label>
          <label class="f">Max dzienna strata %<input type="number" step="any" name="daily" value="${ev.daily}"></label>
          <label class="f">Max całkowita strata %<input type="number" step="any" name="max" value="${ev.max}"></label>
        </div>
        <div class="grid g3">
          <label class="f">Max strata liczona<select name="maxType"><option value="static" ${ev.maxType === 'static' ? 'selected' : ''}>od salda początkowego</option><option value="trailing" ${ev.maxType === 'trailing' ? 'selected' : ''}>od szczytu (trailing)</option></select></label>
          <label class="f">Dzienny limit od<select name="dailyBasis"><option value="initial" ${ev.dailyBasis === 'initial' ? 'selected' : ''}>salda początkowego</option><option value="dayStart" ${ev.dailyBasis === 'dayStart' ? 'selected' : ''}>salda z początku dnia</option></select></label>
          <label class="f">Reset dnia (UTC)<input type="time" name="reset" value="${ev.reset || '00:00'}"></label>
        </div>
        <div class="grid g3">
          <label class="f">Start evala<input type="datetime-local" name="startDate" value="${toLocalInput(ev.startDate)}"></label>
          <label class="f">Ryzyko / trejd %<input type="number" step="any" name="riskPct" value="${ev.riskPct ?? 0.5}"></label>
          <label class="f">Korekta salda $<input type="number" step="any" name="adjust" value="${ev.adjust || 0}" title="Jeśli saldo w panelu CFT różni się od wyliczonego"></label>
        </div>
        <div class="grid g3">
          <label class="f">Min. dni handlu<input type="number" step="1" name="minDays" value="${ev.minDays ?? 0}"></label>
          <label class="f">Podział zysku %<input type="number" step="any" name="split" value="${ev.split ?? 80}"></label>
        </div>
        <div class="hint">Liczone z Twoich zamkniętych trejdów od daty startu + niezrealizowany PnL otwartych pozycji. Sprawdź zasady w panelu CFT i w razie różnicy popraw je tutaj.</div>
      </div>
      <div class="row" style="margin-top:6px">${acc ? '<button type="button" class="btn ghost danger" data-del>Usuń konto</button>' : ''}<span style="flex:1"></span><button type="button" class="btn ghost" data-cancel>Anuluj</button><button class="btn primary">Zapisz</button></div>
    </form></div>`;
  document.body.appendChild(ov);
  const f = $('form', ov);
  ov.onclick = (e) => { if (e.target === ov || e.target.dataset.cancel !== undefined) ov.remove(); };
  f.network.onchange = () => { $('[data-custom]', ov).style.display = f.network.value === 'custom' ? '' : 'none'; if (f.network.value === 'demo' && !acc && !f.isEval.checked) { f.isEval.checked = true; f.isEval.onchange(); } };
  f.isEval.onchange = () => { $('[data-evalcfg]', ov).style.display = f.isEval.checked ? '' : 'none'; };
  f.preset.onchange = () => { const p = EVAL_PRESETS[f.preset.value]; for (const k of ['target', 'daily', 'max', 'maxType', 'dailyBasis', 'reset', 'minDays', 'split']) f[k].value = p[k]; };
  const del = $('[data-del]', ov);
  if (del) del.onclick = async () => {
    const n = S.allTrades.filter((t) => accId(t) === acc.id).length;
    if (!confirm(`Usunąć konto „${acc.name}”?`)) return;
    const deleteTrades = n > 0 && confirm(`Usunąć też ${n} trejdów tego konta? (Anuluj = zostaw trejdy)`);
    await api('/api/accounts/' + acc.id, { method: 'DELETE', body: { deleteTrades } });
    ov.remove(); await reloadSettings(); await loadTrades(); route();
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.name.value.trim() || 'Konto', network: f.network.value, customRestUrl: f.customRestUrl.value.trim() };
    if (f.apiKey.value.trim()) body.apiKey = f.apiKey.value.trim();
    if (f.apiSecret.value.trim()) body.apiSecret = f.apiSecret.value.trim();
    body.eval = f.isEval.checked ? {
      preset: f.preset.value, size: Number(f.size.value) || 0, target: Number(f.target.value), daily: Number(f.daily.value), max: Number(f.max.value),
      maxType: f.maxType.value, dailyBasis: f.dailyBasis.value, reset: f.reset.value || '00:00', startDate: fromLocalInput(f.startDate.value) || Date.now(),
      riskPct: Number(f.riskPct.value) || 0.5, adjust: Number(f.adjust.value) || 0, split: Number(f.split.value) || 80, minDays: Number(f.minDays.value) || 0,
    } : null;
    try {
      const saved = await api('/api/accounts' + (acc ? '/' + acc.id : ''), { method: acc ? 'PUT' : 'POST', body });
      ov.remove();
      await reloadSettings();
      if (!acc) switchAccount(saved.id); else route();
      toast(acc ? 'Zapisano konto' : 'Dodano konto', body.apiKey ? 'Pobieram historię…' : '', 'ok');
      if (body.apiKey) startSync(true, saved.id);
    } catch (err) { toast('Błąd', err.message, 'err'); }
  };
}
async function reloadSettings() { S.settings = await api('/api/settings'); applyAccount(); updateTopbar(); }

// ====================== EVAL ======================
function evalStats(acc) {
  const ev = acc.eval, size = Number(ev.size) || 0, start = ev.startDate || 0;
  const trades = S.allTrades.filter((t) => accId(t) === acc.id && t.closedAt >= start).sort((a, b) => a.closedAt - b.closedAt);
  const positions = S.allPositions.filter((p) => accId(p) === acc.id);
  const base = size + (Number(ev.adjust) || 0);
  const w = S.wallets[acc.id];
  const live = !!(w && w.evalBase !== null && w.evalBase !== undefined && w.usdtBalance !== null && w.usdtBalance !== undefined && w.evalDay);
  let upnl = positions.reduce((s, p) => s + p.unrealisedPnl, 0);
  let realized = trades.reduce((s, t) => s + net(t), 0);
  if (live) { realized = w.usdtBalance - w.evalBase; if (w.usdtEquity !== null && w.usdtEquity !== undefined) upnl = w.usdtEquity - w.usdtBalance; }
  const balance = base + realized, equity = balance + upnl;
  const worst = Math.min(balance, equity); // zysk na otwartej pozycji nie zwiększa zapasu
  // dzień handlowy wg resetu UTC
  const [hh, mm] = String(ev.reset || '00:00').split(':').map(Number);
  const dayStartOf = (ms) => { const d = new Date(ms); d.setUTCHours(hh || 0, mm || 0, 0, 0); if (d.getTime() > ms) d.setTime(d.getTime() - DAY); return d.getTime(); };
  const now = Date.now();
  const dayStart = dayStartOf(now), nextReset = dayStart + DAY;
  const balAt = (ms) => base + trades.filter((t) => t.closedAt < ms).reduce((s, t) => s + net(t), 0);
  const dayStartBal = live && w.evalDay.dayStart === dayStart ? base + (w.evalDay.wallet - w.evalBase) : balAt(Math.max(dayStart, 0));
  const dailyAmt = (ev.dailyBasis === 'dayStart' ? dayStartBal : size) * ev.daily / 100;
  const todayRealized = balance - dayStartBal;
  const dailyFloor = dayStartBal - dailyAmt;
  // max strata (statyczna albo od szczytu)
  let peak = base, run = base;
  for (const t of trades) { run += net(t); peak = Math.max(peak, run); }
  peak = Math.max(peak, balance);
  const maxAmt = size * ev.max / 100;
  const maxFloor = ev.maxType === 'trailing' ? Math.min(peak - maxAmt, base) : base - maxAmt;
  const targetBal = base + size * ev.target / 100;
  // historia: czy któraś granica została przekroczona na zamkniętych trejdach
  let breach = null; run = base; let pk = base;
  const dayBase = new Map();
  for (const t of trades) {
    const ds = dayStartOf(t.closedAt);
    if (!dayBase.has(ds)) dayBase.set(ds, run);
    run += net(t); pk = Math.max(pk, run);
    const dAmt = (ev.dailyBasis === 'dayStart' ? dayBase.get(ds) : size) * ev.daily / 100;
    const mf = ev.maxType === 'trailing' ? Math.min(pk - maxAmt, base) : base - maxAmt;
    if (!breach && run <= mf) breach = { type: 'max', at: t.closedAt };
    if (!breach && run <= dayBase.get(ds) - dAmt) breach = { type: 'daily', at: t.closedAt };
  }
  if (!breach && worst <= maxFloor) breach = { type: 'max', at: now, live: true };
  if (!breach && worst <= dailyFloor) breach = { type: 'daily', at: now, live: true };
  const days = new Set(trades.map((t) => dayStartOf(t.closedAt))).size;
  const passed = !breach && balance >= targetBal && days >= (ev.minDays || 0);
  const risk = size * (ev.riskPct || 0.5) / 100;
  return {
    ev, size, base, trades, positions, upnl, realized, balance, equity, targetBal, toTarget: targetBal - balance,
    profitPct: (realized / size) * 100, targetAmt: size * ev.target / 100,
    dayStart, nextReset, dayStartBal, todayPnl: equity - dayStartBal, todayRealized, dailyAmt, dailyFloor, dailyRoom: worst - dailyFloor,
    dailyCap: Math.max(balance, dayStartBal) - dailyFloor, live, liveEst: live && (w.evalBaseEst || w.evalDay.est),
    maxAmt, maxFloor, maxRoom: worst - maxFloor, peak, breach, passed, days, risk,
    lossesToday: risk > 0 ? Math.floor(Math.max(0, worst - dailyFloor) / risk) : 0, lossesTotal: risk > 0 ? Math.floor(Math.max(0, worst - maxFloor) / risk) : 0,
    st: calcStats(trades),
  };
}
const pctClamp = (v) => Math.max(0, Math.min(100, v));
function evalBar(fillPct, color, markers = '') { return `<div class="ebar"><i style="width:${pctClamp(fillPct)}%;background:${color}"></i>${markers}</div>`; }
const roomColor = (room, amt) => (room <= 0 ? 'var(--red)' : room / amt < 0.3 ? 'var(--red)' : room / amt < 0.6 ? 'var(--accent)' : 'var(--green)');

function renderEval(el, arg) {
  const evAccs = (S.settings.accounts || []).filter((a) => a.eval);
  if (!evAccs.length) {
    el.innerHTML = `<div class="card empty"><div class="big">🏁</div><h2>Brak konta eval</h2><p>Dodaj konto demo z kluczem API i zaznacz „To konto to eval”. Zobaczysz tu postęp do celu i zapas do limitów strat.</p><button class="btn primary" onclick="accountModal()">+ Dodaj konto eval</button></div>`;
    return;
  }
  const acc = evAccs.find((a) => a.id === S.account);
  if (!acc) {
    el.innerHTML = `<div class="card empty"><div class="big">🏁</div><h2>Wybierz konto eval</h2><p>Aktywne konto (${esc(curAcc()?.name || '')}) nie jest evalem.</p><div class="row" style="justify-content:center">${evAccs.map((a) => `<button class="btn primary" onclick="switchAccount('${esc(a.id)}')">${esc(a.name)}</button>`).join('')}</div></div>`;
    return;
  }
  el.innerHTML = `${evAccs.length > 1 ? `<div class="seg" style="margin-bottom:14px">${evAccs.map((a) => `<button class="${a.id === acc.id ? 'on' : ''}" onclick="switchAccount('${esc(a.id)}')">${esc(a.name)}</button>`).join('')}</div>` : ''}
    <div id="evalBox"></div>
    <div class="grid split" style="margin-top:14px">
      <div class="card"><h3>Saldo evala <span class="right muted" style="font-size:12px">linie: cel · limit dzienny · max strata</span></h3><div class="chart-box" id="evChart"></div></div>
      <div class="card"><h3>Dni</h3><div id="evDays" class="tbl-wrap"></div></div>
    </div>${evalHistoryHTML(acc)}`;
  updateEvalLive();
  const e = evalStats(acc);
  // wykres salda
  const ch = makeChart($('#evChart'), { timeScale: { borderColor: cssVar('--line'), timeVisible: true } });
  const ser = ch.addLineSeries({ color: cssVar('--accent'), lineWidth: 2 });
  let run = e.base, lastT = 0;
  const pts = [{ time: localSec(e.ev.startDate || (e.trades[0]?.closedAt || Date.now()) - 60000), value: e.base }];
  lastT = pts[0].time;
  for (const t of e.trades) { run += net(t); let time = localSec(t.closedAt); if (time <= lastT) time = lastT + 1; lastT = time; pts.push({ time, value: +run.toFixed(2) }); }
  const nowT = Math.max(localSec(Date.now()), lastT + 1);
  pts.push({ time: nowT, value: +e.equity.toFixed(2) });
  ser.setData(pts);
  ser.createPriceLine({ price: e.targetBal, color: cssVar('--green'), lineWidth: 2, lineStyle: 2, title: 'Cel' });
  ser.createPriceLine({ price: e.maxFloor, color: cssVar('--red'), lineWidth: 2, lineStyle: 0, title: 'Max strata' });
  ser.createPriceLine({ price: e.dailyFloor, color: '#f97316', lineWidth: 1, lineStyle: 2, title: 'Limit dziś' });
  ser.createPriceLine({ price: e.base, color: cssVar('--muted'), lineWidth: 1, lineStyle: 1, title: 'Start' });
  ch.priceScale('right').applyOptions({ autoScale: true });
  ser.applyOptions({ autoscaleInfoProvider: (orig) => { const r = orig(); if (!r) return r; return { priceRange: { minValue: Math.min(r.priceRange.minValue, e.maxFloor) - e.size * 0.005, maxValue: Math.max(r.priceRange.maxValue, e.targetBal) + e.size * 0.005 } }; } });
  ch.timeScale().fitContent();
  // dni
  const byDay = new Map();
  const [hh, mm] = String(e.ev.reset || '00:00').split(':').map(Number);
  for (const t of e.trades) { const d = new Date(t.closedAt); d.setUTCHours(hh || 0, mm || 0, 0, 0); if (d.getTime() > t.closedAt) d.setTime(d.getTime() - DAY); const k = d.getTime(); const o = byDay.get(k) || { pnl: 0, n: 0 }; o.pnl += net(t); o.n++; byDay.set(k, o); }
  $('#evDays').innerHTML = byDay.size ? `<table class="tbl"><thead><tr><th>Dzień</th><th class="r">Trejdy</th><th class="r">PnL</th><th class="r">Limit</th></tr></thead><tbody>${[...byDay.entries()].sort((a, b) => b[0] - a[0]).map(([k, o]) => `<tr style="cursor:default"><td>${fmtDate(k + 1, false)}</td><td class="r muted">${o.n}</td><td class="r num ${cls(o.pnl)}">${fmtMoney(o.pnl)}</td><td class="r muted">${o.pnl < 0 ? fmtPct((-o.pnl / e.dailyAmt) * 100, 0) : '—'}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">Brak zamkniętych trejdów od startu evala.</div>';
}
function endEvalModal() {
  const acc = curAcc(); if (!acc?.eval) return;
  const e = evalStats(acc);
  const ov = document.createElement('div');
  ov.className = 'overlay'; ov.style.justifyContent = 'center';
  ov.innerHTML = `<div class="modal"><h2>Zakończ ten eval</h2>
    <form class="grid" style="gap:12px">
      <div class="hint">Wynik tego podejścia: <b class="${cls(e.realized)}">${fmtMoney(e.realized)}</b> · ${e.st.n} trejdów · start ${fmtDate(e.ev.startDate, false)}. Trejdy zostają w dzienniku, a liczniki evala startują od zera.</div>
      <label class="f">Jak się skończył?<select name="result">
        <option value="oblany" ${e.breach ? 'selected' : ''}>Oblany</option><option value="zdany" ${e.passed ? 'selected' : ''}>Zdany</option><option value="przerwany" ${!e.breach && !e.passed ? 'selected' : ''}>Przerwany / reset</option></select></label>
      <label class="f">Notatka (czego się nauczyłem)<textarea name="note" rows="3" placeholder="np. za duży size, 2 straty z rzędu przekroczyły limit przez opłaty i poślizg"></textarea></label>
      <div class="grid g2">
        <label class="f">Nowy eval – wielkość konta $<input type="number" step="any" name="size" value="${e.size}"></label>
        <label class="toggle" style="align-self:end"><input type="checkbox" name="restart" checked> Zacznij nowy eval od teraz</label>
      </div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-cancel>Anuluj</button><button class="btn primary">Zapisz</button></div>
    </form></div>`;
  document.body.appendChild(ov);
  const f = $('form', ov);
  ov.onclick = (ev) => { if (ev.target === ov || ev.target.dataset.cancel !== undefined) ov.remove(); };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const hist = [...(acc.eval.history || []), { start: e.ev.startDate, end: Date.now(), result: f.result.value, pnl: +e.realized.toFixed(2), trades: e.st.n, size: e.size, note: f.note.value.trim() }];
    const restart = f.restart.checked;
    const evalCfg = restart ? { ...acc.eval, size: Number(f.size.value) || e.size, startDate: Date.now(), adjust: 0, history: hist } : { ...acc.eval, history: hist, ended: Date.now() };
    try {
      await api('/api/accounts/' + acc.id, { method: 'PUT', body: { eval: evalCfg, evalReset: restart } });
      ov.remove();
      await reloadSettings();
      route();
      toast(restart ? 'Nowy eval wystartował' : 'Zapisano wynik evala', restart ? 'Liczniki od zera, saldo z Bybit jako baza.' : '', 'ok');
    } catch (err) { toast('Błąd', err.message, 'err'); }
  };
}
function evalHistoryHTML(acc) {
  const h = acc.eval?.history || [];
  if (!h.length) return '';
  return `<div class="card" style="margin-top:14px"><h3>Poprzednie podejścia</h3><table class="tbl"><thead><tr><th>Okres</th><th>Wynik</th><th class="r">PnL</th><th class="r">Trejdy</th><th>Notatka</th></tr></thead><tbody>
    ${h.slice().reverse().map((x) => `<tr style="cursor:default"><td class="muted">${fmtDate(x.start, false)} – ${fmtDate(x.end, false)}</td>
      <td><span class="pill ${x.result === 'zdany' ? 'long' : x.result === 'oblany' ? 'short' : 'tag'}">${esc(x.result)}</span></td>
      <td class="r num ${cls(x.pnl)}">${fmtMoney(x.pnl)}</td><td class="r muted">${x.trades}</td><td class="muted" style="white-space:normal">${esc(x.note || '')}</td></tr>`).join('')}
  </tbody></table></div>`;
}
function updateEvalLive() {
  const box = $('#evalBox'); if (!box) return;
  const acc = curAcc(); if (!acc?.eval) return;
  const e = evalStats(acc);
  const status = e.breach ? `<span class="pill short" style="font-size:13px;padding:3px 10px">✗ ${e.breach.live ? 'LIMIT PRZEKROCZONY TERAZ' : 'PRAWDOPODOBNIE OBLANY'}</span>`
    : e.passed ? '<span class="pill long" style="font-size:13px;padding:3px 10px">✓ CEL OSIĄGNIĘTY</span>' : '<span class="pill tag" style="font-size:13px;padding:3px 10px">W trakcie</span>';
  const resetIn = e.nextReset - Date.now();
  const tgtPct = (e.realized / e.targetAmt) * 100;
  const maxUsed = Math.max(0, e.base - Math.min(e.balance, e.equity));
  box.innerHTML = `<div class="card ev-head">
      <div><div class="muted" style="font-size:12px">${esc(acc.name)} · ${fmtMoney(e.size, false, 0)} · start ${fmtDate(e.ev.startDate, false)} · ${e.days} dni handlu · ${e.st.n} trejdów</div>
        <div class="row" style="gap:14px;margin-top:4px"><span class="ev-big num">${fmtMoney(e.equity, false)}</span>${status}</div>
        <div class="muted" style="font-size:12px;margin-top:2px">saldo ${fmtMoney(e.balance, false)}${e.positions.length ? ` · otwarte: <b class="${cls(e.upnl)}">${fmtMoney(e.upnl)}</b>` : ''} · wynik <b class="${cls(e.realized)}">${fmtMoney(e.realized)} (${fmtPct(e.profitPct, 2)})</b></div>
        <div class="dim" style="font-size:11px;margin-top:3px">${e.live ? `● saldo z Bybit na żywo${e.liveEst ? ' (baza szacowana z trejdów – dokładna od następnego dnia lub po „Nowy eval”)' : ''}` : '○ liczone z zaimportowanych trejdów – może się spóźniać o kilka sekund'}</div>
        ${e.breach ? `<div class="neg" style="font-size:12px;margin-top:4px">${e.breach.type === 'daily' ? 'Przekroczony dzienny limit straty' : 'Przekroczona maksymalna strata'} ${e.breach.live ? '(na bieżącym equity)' : '– ' + fmtDate(e.breach.at) + ' (wg zamkniętych trejdów)'}. Sprawdź status w panelu CFT.</div>` : ''}
      </div>
      <div class="row" style="gap:6px;align-self:flex-start">${box.dataset.compact ? '' : `<button class="btn sm" onclick="accountModal(curAcc())">Zasady</button>`}<button class="btn sm ${e.breach ? 'primary' : ''}" onclick="endEvalModal()">${e.breach ? 'Oblany → zacznij nowy' : 'Zakończ / nowy eval'}</button></div>
    </div>
    <div class="ev-sum">
      <div><span>Możesz jeszcze stracić</span><b style="color:${roomColor(Math.min(e.dailyRoom, e.maxRoom), Math.min(e.dailyAmt, e.maxAmt))}">${fmtMoney(Math.max(0, Math.min(e.dailyRoom, e.maxRoom)), false)}</b><em>${e.maxRoom <= e.dailyRoom ? 'limit całkowity' + (e.ev.max === e.ev.daily ? ' (= dzienny – liczy się łącznie od startu)' : '') : 'limit dzienny – reset o ' + esc(e.ev.reset || '00:00') + ' UTC'}</em></div>
      <div><span>Do zdania</span><b class="${e.toTarget <= 0 ? 'pos' : ''}">${e.toTarget <= 0 ? 'cel ✓' : fmtMoney(e.toTarget, false)}</b><em>cel +${fmtMoney(e.targetAmt, false, 0)} (${e.ev.target}%)</em></div>
      <div><span>Dni handlu</span><b>${e.days}${e.ev.minDays ? ' / ' + e.ev.minDays : ''}</b><em>${e.ev.minDays ? (e.days >= e.ev.minDays ? 'minimum spełnione' : `jeszcze ${e.ev.minDays - e.days} dni z trejdem`) : 'bez minimum'}</em></div>
      <div><span>Ryzyko / trejd</span><b>${fmtMoney(e.risk, false, 0)}</b><em>${e.risk ? Math.floor(Math.max(0, Math.min(e.dailyRoom, e.maxRoom)) / e.risk) + ' strat do oblania' : ''}</em></div>
    </div>
    <div class="grid g3" style="margin-top:14px">
      <div class="card ev-card"><div class="ev-l">🎯 Do zdania</div>
        <div class="ev-v num ${e.toTarget <= 0 ? 'pos' : ''}">${e.toTarget <= 0 ? 'Cel osiągnięty' : fmtMoney(e.toTarget, false)}</div>
        ${evalBar(tgtPct, 'var(--green)')}
        <div class="ev-s">${fmtMoney(e.realized)} z ${fmtMoney(e.targetAmt, false)} (${fmtPct(Math.max(0, tgtPct), 0)}) · cel ${e.ev.target}% = saldo ${fmtMoney(e.targetBal, false)}${e.risk ? ` · ok. ${Math.max(0, Math.ceil(e.toTarget / (e.risk * 2)))} wygranych po 2R` : ''}</div></div>
      <div class="card ev-card"><div class="ev-l">📅 Dzienny limit straty <span class="dim">· reset za ${fmtDur(resetIn)}</span></div>
        <div class="ev-v num" style="color:${roomColor(e.dailyRoom, e.dailyAmt)}">zapas ${fmtMoney(Math.max(0, e.dailyRoom), false)}</div>
        ${evalBar(e.dailyCap > 0 ? ((e.dailyCap - Math.max(0, e.dailyRoom)) / e.dailyCap) * 100 : 100, roomColor(e.dailyRoom, e.dailyAmt))}
        <div class="ev-s">dziś zrealizowane <b class="${cls(e.todayRealized)}">${fmtMoney(e.todayRealized)}</b>${e.positions.length ? ` · otwarte <b class="${cls(e.upnl)}">${fmtMoney(e.upnl)}</b>` : ''}<br>
          limit dziś: ${fmtMoney(e.dailyAmt, false, 0)}${e.todayRealized > 0 ? ` + dzisiejszy zysk ${fmtMoney(e.todayRealized, false, 0)} = <b>${fmtMoney(e.dailyAmt + e.todayRealized, false, 0)}</b>` : ''} · oblanie przy ${fmtMoney(e.dailyFloor, false)}${e.risk ? ` · <b>${e.lossesToday}</b> strat po ${fmtMoney(e.risk, false, 0)}` : ''}</div></div>
      <div class="card ev-card"><div class="ev-l">🛑 Max strata (${e.ev.maxType === 'trailing' ? 'od szczytu' : 'od startu'})</div>
        <div class="ev-v num" style="color:${roomColor(e.maxRoom, e.maxAmt)}">zapas ${fmtMoney(Math.max(0, e.maxRoom), false)}</div>
        ${evalBar((maxUsed / e.maxAmt) * 100, roomColor(e.maxRoom, e.maxAmt))}
        <div class="ev-s">limit −${fmtMoney(e.maxAmt, false)} (${e.ev.max}%) · oblanie przy equity ${fmtMoney(e.maxFloor, false)}${e.risk ? ` · <b>${e.lossesTotal}</b> strat po ${fmtMoney(e.risk, false, 0)} do oblania` : ''}</div></div>
    </div>
    ${box.dataset.compact ? '' : `<div class="kpis" style="margin-top:14px">
      ${kpi('Win rate', fmtPct(e.st.winRate), `${e.st.wins}W / ${e.st.losses}L`)}
      ${kpi('Profit factor', e.st.pf === Infinity ? '∞' : fmtNum(e.st.pf))}
      ${kpi('Śr. R', e.st.avgR === null ? '—' : fmtNum(e.st.avgR) + 'R')}
      ${kpi('Najgorszy trejd', fmtMoney(e.st.worst), '', 'neg')}
      ${kpi('Ryzyko / trejd', fmtMoney(e.risk, false), `${e.ev.riskPct ?? 0.5}% konta`)}
      ${kpi('Po zdaniu (' + (e.ev.split || 80) + '%)', 'z $1 000 → ' + fmtMoney(1000 * (e.ev.split || 80) / 100, false, 0), 'zysk na koncie funded')}
    </div>`}`;
}

// ====================== topbar / sync / SSE ======================
function updateTopbar() {
  updateNav();
  const accs = S.settings.accounts || [];
  const sel = $('#accSel');
  sel.classList.toggle('hidden', accs.length < 2);
  const opts = accs.map((a) => `<option value="${esc(a.id)}" ${a.id === S.account ? 'selected' : ''}>${esc(a.name)}${a.network === 'demo' ? ' (demo)' : ''}</option>`).join('');
  if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
  sel.value = S.account;
  const strip = $('#evalStrip');
  const acc = curAcc();
  if (acc?.eval) {
    const e = evalStats(acc);
    strip.classList.remove('hidden');
    strip.innerHTML = `<a href="#/results" title="Szczegóły evala">
      <span>🎯 <b class="${e.toTarget <= 0 ? 'pos' : ''}">${e.toTarget <= 0 ? 'cel ✓' : fmtMoney(e.toTarget, false, 0)}</b></span>
      <span style="color:${roomColor(e.dailyRoom, e.dailyAmt)}">dziś zapas <b>${fmtMoney(Math.max(0, e.dailyRoom), false, 0)}</b></span>
      <span style="color:${roomColor(e.maxRoom, e.maxAmt)}">max zapas <b>${fmtMoney(Math.max(0, e.maxRoom), false, 0)}</b></span></a>`;
    // ostrzeżenie raz dziennie przy małym zapasie
    const wk = 'evWarn_' + acc.id + '_' + e.dayStart;
    if (e.dailyRoom > 0 && e.dailyRoom / e.dailyAmt < 0.3 && !store.get(wk, false)) { store.set(wk, true); toast('⚠ Blisko dziennego limitu', `Zostało ${fmtMoney(e.dailyRoom, false)} do oblania dziś. Rozważ koniec handlu na dziś.`, 'err', 15000); }
  } else strip.classList.add('hidden');
  const w = S.wallet;
  const upnl = S.positions.reduce((s, p) => s + p.unrealisedPnl, 0);
  const today = S.trades.filter((t) => dayKey(t.closedAt) === dayKey(Date.now())).reduce((s, t) => s + net(t), 0);
  $('#walletChip').innerHTML = (w && !curAcc()?.eval ? `<div>Equity<b>${fmtMoney(w.totalEquity, false)}</b></div>` : '') +
    (S.positions.length ? `<div>uPnL<b class="${cls(upnl)}">${fmtMoney(upnl)}</b></div>` : '') +
    `<div>Dziś<b class="${cls(today)}">${fmtMoney(today)}</b></div>`;
  const b = $('#posBadge');
  b.textContent = S.positions.length; b.classList.toggle('hidden', !S.positions.length);
  const c = S.conn;
  const dot = $('#connDot');
  dot.className = 'status-dot ' + (c.private === 'live' ? 'live' : c.private === 'error' ? 'err' : c.private === 'off' || !c.private ? '' : 'warn');
  dot.title = c.private === 'live' ? 'Połączono z Bybit na żywo' : (c.error || 'Brak połączenia live');
  dot.dataset.t = c.private === 'live' ? 'Bybit live' : c.private === 'off' || !c.private ? (S.settings.hasKeys ? 'live wyłączony' : 'nie połączono') : c.private === 'error' ? 'błąd połączenia' : 'łączenie…';

  $('#syncBtn').title = 'Synchronizuj z Bybit · ostatnio: ' + ago(S.sync.lastRun || S.sync.lastSync);
  const sb = $('#syncBtn');
  sb.disabled = !!S.sync.running;
  sb.querySelector('svg').classList.toggle('spin', !!S.sync.running);
  sb.querySelector('span').textContent = S.sync.running ? `${Math.round((S.sync.progress || 0) * 100)}%` : 'Sync';
  $('#syncBar').style.width = S.sync.running ? `${(S.sync.progress || 0) * 100}%` : '0';
}

async function startSync(full = false, accountId = null) {
  if (!S.settings.hasKeys) { toast('Brak kluczy API', 'Dodaj klucz Bybit w ustawieniach', 'err', 4000, { label: 'Przejdź do ustawień', fn: () => (location.hash = '#/settings') }); return; }
  try { S.sync = await api('/api/sync', { method: 'POST', body: { full, accountId } }); updateTopbar(); } catch (e) { toast('Błąd synchronizacji', e.message, 'err'); }
}

async function loadTrades() {
  S.allTrades = await api('/api/trades');
  applyAccount();
  rerender();
  updateTopbar();
}

let syncWasRunning = false;
function connectStream() {
  Backend.subscribe((m) => {
    switch (m.type) {
      case 'hello':
        S.allPositions = m.data.positions; S.allOrders = m.data.orders || []; S.wallets = m.data.wallets || {}; S.conns = m.data.conns || {}; S.sync = { ...S.sync, ...m.data.sync };
        applyAccount();
        updateTopbar(); if (currentView === 'live') liveUpdate();
        break;
      case 'positions':
        S.allPositions = m.data; S.positions = m.data.filter(accMatch);
        if (currentView === 'eval') updateEvalLive();
        if (m.data.some((p) => !S.drafts[p.key] || !S.drafts[p.key].openedAt)) {
          api('/api/live').then((l) => { for (const [k, d] of Object.entries(l.drafts)) if (!S.drafts[k]?.openedAt) S.drafts[k] = d; if (currentView === 'live') { liveBuilt = ''; liveUpdate(); } }).catch(() => {});
        }
        if (currentView === 'live') liveUpdate(); else { updateTopbar(); renderDashPositions(); }
        redrawOrderBoxes();
        if (currentView === 'chart') updateChartPos();
        break;
      case 'orders': S.allOrders = m.data; S.orders = m.data.filter(accMatch); redrawOrderBoxes(); break;
      case 'wallets': S.wallets = m.data; S.wallet = m.data[S.account] || null; updateTopbar(); updateEvalLive(); break;
      case 'conn': S.conns = m.data; S.conn = m.data[S.account] || {}; updateTopbar(); if (currentView === 'live') liveUpdate(); break;
      case 'execution':
        for (const e of m.data) if (e.type === 'Trade') toast(`${e.side === 'Buy' ? '🟢' : '🔴'} ${e.symbol} ${e.side}`, `${fmtQty(e.qty)} @ ${fmtPrice(e.price)}`, '', 3500);
        break;
      case 'positionClosed': {
        const p = m.data;
        toast(`Pozycja zamknięta: ${p.symbol} ${p.side}`, 'Za chwilę pojawi się w dzienniku – dodaj opis!', 'ok', 8000);
        if (S.settings.notifications && 'Notification' in window && Notification.permission === 'granted') {
          new Notification(`Zamknięto ${p.symbol} ${p.side}`, { body: `uPnL przy zamknięciu ≈ ${fmtMoney(p.unrealisedPnl)} — opisz trejd w dzienniku` });
        }
        break;
      }
      case 'sync':
        S.sync = m.data; updateTopbar();
        if (syncWasRunning && !m.data.running) {
          if (m.data.lastError) toast('Błąd synchronizacji', m.data.lastError, 'err', 8000);
          else if (m.data.imported) {
            toast(`Zaimportowano ${m.data.imported} trejd${m.data.imported === 1 ? '' : 'ów'}`, '', 'ok', 6000, { label: 'Opisz najnowszy →', fn: () => { const t = S.trades.slice().sort((a, b) => b.closedAt - a.closedAt)[0]; t && openTrade(t.id); } });
          }
          if (m.data.imported) loadTrades(); else updateTopbar();
        }
        syncWasRunning = m.data.running;
        break;
      case 'trades':
        if (!S.sync.running) loadTrades();
        break;
      case 'transport':
        S.settings.transport = m.data.name;
        break;
    }
  });
}

// ====================== init ======================
function applyTheme() { document.documentElement.dataset.theme = store.get('theme', 'dark'); }
function toggleTheme() { store.set('theme', store.get('theme', 'dark') === 'dark' ? 'light' : 'dark'); applyTheme(); route(); }
$('#syncBtn').onclick = () => startSync(false);
$('#accSel').onchange = (e) => switchAccount(e.target.value);
$('#palBtn').onclick = openPalette;
$('#ovBtn').onclick = () => openOverlay();
$('#addTradeBtn').onclick = () => manualTradeModal();

(async function init() {
  applyTheme();
  try {
    await Backend.init();
    const [settings, trades, live, sync] = await Promise.all([api('/api/settings'), api('/api/trades'), api('/api/live'), api('/api/sync')]);
    S.settings = settings; S.allTrades = trades; S.allPositions = live.positions; S.allOrders = live.orders || []; S.wallets = live.wallets || {}; S.conns = live.conns || {}; S.drafts = live.drafts; S.sync = sync;
    applyAccount();
  } catch (e) { toast('Nie można połączyć z serwerem', e.message, 'err', 10000); }
  if (!S.settings.hasKeys && !location.hash) location.hash = '#/settings';
  route();
  updateTopbar();
  connectStream();
  setInterval(() => { updateTopbar(); if (currentView === 'eval') updateEvalLive(); }, 30000);
  if (S.trades.length > 20 && Date.now() - (Backend.lastBackup || 0) > 14 * DAY) {
    setTimeout(() => toast('Zrób kopię zapasową', 'Dane są tylko w tej przeglądarce. Pobierz backup (zajmie chwilę).', '', 12000, { label: '⬇ Pobierz backup', fn: () => Backend.backup() }), 4000);
  }
  // odśwież szkice, gdy przybywa nowych pozycji
  setInterval(async () => { if (currentView === 'live') { const l = await api('/api/live').catch(() => null); if (l) { for (const [k, d] of Object.entries(l.drafts)) if (!S.drafts[k]) S.drafts[k] = d; } } }, 15000);
})();
