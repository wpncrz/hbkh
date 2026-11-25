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
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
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
  positions: [],
  wallet: null,
  drafts: {},
  conn: {},
  sync: {},
  period: store.get('period', '30d'),
  filters: store.get('filters', { q: '', side: '', result: '', setup: '', tag: '', source: '', from: '', to: '', sort: 'closedAt', dir: -1 }),
};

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
const VIEWS = { dashboard: 'Dashboard', live: 'Pozycje live', journal: 'Dziennik', calendar: 'Kalendarz', stats: 'Statystyki', settings: 'Ustawienia' };
let currentView = '';
let viewCleanup = [];
function route() {
  const [v, arg] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/');
  const view = VIEWS[v] ? v : 'dashboard';
  viewCleanup.forEach((f) => f()); viewCleanup = [];
  currentView = view;
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.v === view));
  $('#pageTitle').textContent = VIEWS[view];
  const el = $('#view');
  el.innerHTML = '';
  ({ dashboard: renderDashboard, live: renderLive, journal: renderJournal, calendar: renderCalendar, stats: renderStats, settings: renderSettings })[view](el, arg);
}
window.addEventListener('hashchange', route);
function rerender() { if (currentView && currentView !== 'settings' && currentView !== 'live') route(); }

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
    <div class="card"><h3>Otwarte pozycje <a class="right" href="#/live">wszystkie →</a></h3><div id="dashPos"></div></div>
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
  el.innerHTML = `<table class="tbl"><tbody>${S.positions.map((p) => `<tr onclick="location.hash='#/live'">
    <td><span class="sym">${esc(p.symbol)}</span> <span class="pill ${p.side.toLowerCase()}">${p.side}</span></td>
    <td class="r num muted">${fmtPrice(p.markPrice)}</td>
    <td class="r num ${cls(p.unrealisedPnl)}">${fmtMoney(p.unrealisedPnl)}</td></tr>`).join('')}</tbody></table>`;
}

// ====================== trades table ======================
function tradeR(t) { const r = rOf(t); return r === null ? '<span class="dim">—</span>' : `<span class="${cls(r)}">${fmtNum(r)}R</span>`; }
function tradesTable(list, sortable = true) {
  const f = S.filters;
  const th = (k, l, r = '') => `<th class="${r}" data-sort="${k}">${l}${sortable && f.sort === k ? (f.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`;
  return `<table class="tbl"><thead><tr>
    ${th('closedAt', 'Zamknięcie')}${th('symbol', 'Symbol')}${th('side', 'Kier.')}${th('qty', 'Ilość', 'r')}${th('entryPrice', 'Wejście', 'r')}${th('exitPrice', 'Wyjście', 'r')}
    ${th('pnl', 'PnL', 'r')}${th('r', 'R', 'r')}${th('dur', 'Czas', 'r')}${th('setup', 'Setup')}<th></th></tr></thead>
    <tbody>${list.map((t) => `<tr data-id="${t.id}">
      <td class="muted">${fmtDate(t.closedAt)}</td>
      <td class="sym">${t.favorite ? `<span style="color:var(--accent)">★</span> ` : ''}${esc(t.symbol)}${t.liquidated ? ' <span class="pill short">LIQ</span>' : ''}</td>
      <td><span class="pill ${String(t.side).toLowerCase()}">${t.side}</span></td>
      <td class="r num">${fmtQty(t.qty)}</td>
      <td class="r num">${fmtPrice(t.entryPrice)}</td>
      <td class="r num">${fmtPrice(t.exitPrice)}</td>
      <td class="r num ${cls(t.pnl)}"><b>${fmtMoney(t.pnl)}</b></td>
      <td class="r num">${tradeR(t)}</td>
      <td class="r muted">${t.openedAt ? fmtDur(t.closedAt - t.openedAt) : '—'}</td>
      <td>${t.setup ? `<span class="pill tag">${esc(t.setup)}</span>` : ''} ${(t.tags || []).slice(0, 2).map((x) => `<span class="pill tag">#${esc(x)}</span>`).join(' ')}</td>
      <td><span class="icons"><span class="${t.notes ? 'on' : ''}" title="Notatka">${ICON.note}</span><span class="${t.screenshots?.length ? 'on' : ''}" title="Zdjęcia">${ICON.img}</span>${t.source === 'bybit' ? `<span title="Import z Bybit" style="color:var(--accent)">${ICON.bolt}</span>` : ''}</span></td>
    </tr>`).join('')}</tbody></table>`;
}
function bindTradeRows(root, list) {
  root.querySelectorAll('tbody tr[data-id]').forEach((tr) => tr.onclick = () => openTrade(tr.dataset.id, list.map((t) => t.id)));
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
    if (f.tag && !(t.tags || []).includes(f.tag) && !(t.mistakes || []).includes(f.tag)) return false;
    if (f.source && t.source !== f.source) return false;
    if (f.from && t.closedAt < new Date(f.from + 'T00:00').getTime()) return false;
    if (f.to && t.closedAt > new Date(f.to + 'T23:59:59').getTime()) return false;
    return true;
  });
  const key = f.sort;
  const val = (t) => key === 'r' ? (rOf(t) ?? -1e9) : key === 'dur' ? (t.openedAt ? t.closedAt - t.openedAt : -1) : t[key];
  list.sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * f.dir; });
  return list;
}

function renderJournal(el) {
  const f = S.filters;
  const setups = [...new Set([...(S.settings.setups || []), ...S.trades.map((t) => t.setup).filter(Boolean)])];
  const tags = [...new Set([...S.trades.flatMap((t) => t.tags || []), ...(S.settings.mistakes || [])])];
  el.innerHTML = `<div class="filters">
    <input type="search" id="fq" placeholder="Szukaj: symbol, notatka, tag…" value="${esc(f.q)}">
    <select id="fside"><option value="">Long + Short</option><option ${f.side === 'Long' ? 'selected' : ''}>Long</option><option ${f.side === 'Short' ? 'selected' : ''}>Short</option></select>
    <select id="fres"><option value="">Wszystkie</option><option value="win" ${f.result === 'win' ? 'selected' : ''}>Zyskowne</option><option value="loss" ${f.result === 'loss' ? 'selected' : ''}>Stratne</option><option value="nojournal" ${f.result === 'nojournal' ? 'selected' : ''}>Bez opisu</option><option value="fav" ${f.result === 'fav' ? 'selected' : ''}>★ Ulubione</option></select>
    <select id="fsetup"><option value="">Każdy setup</option>${setups.map((s) => `<option ${f.setup === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <select id="ftag"><option value="">Tag / błąd</option>${tags.map((s) => `<option ${f.tag === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <select id="fsrc"><option value="">Źródło</option><option value="bybit" ${f.source === 'bybit' ? 'selected' : ''}>Bybit</option><option value="manual" ${f.source === 'manual' ? 'selected' : ''}>Ręczne</option></select>
    <input type="date" id="ffrom" value="${f.from}" title="Od"> <input type="date" id="fto" value="${f.to}" title="Do">
    <button class="btn ghost sm" id="freset">Wyczyść</button>
    <button class="btn sm" onclick="Backend.exportCsv()" style="margin-left:auto">⬇ CSV</button>
  </div>
  <div id="jsum" class="kpis"></div>
  <div class="card" style="padding:0"><div class="tbl-wrap" id="jtable"></div></div>`;

  const draw = () => {
    store.set('filters', S.filters);
    const list = filterTrades();
    const st = calcStats(list);
    $('#jsum').innerHTML = kpi('Trejdy', st.n, `${st.wins}W / ${st.losses}L`) + kpi('Net PnL', fmtMoney(st.total), '', cls(st.total)) + kpi('Win rate', fmtPct(st.winRate)) +
      kpi('Profit factor', st.pf === Infinity ? '∞' : fmtNum(st.pf)) + kpi('Śr. R', st.avgR === null ? '—' : fmtNum(st.avgR) + 'R') + kpi('Opłaty', fmtMoney(-Math.abs(st.fees)), `funding ${fmtMoney(-st.funding)}`, 'neg');
    const tbl = $('#jtable');
    tbl.innerHTML = list.length ? tradesTable(list) : '<div class="empty">Brak trejdów dla wybranych filtrów</div>';
    bindTradeRows(tbl, list);
    tbl.querySelectorAll('th[data-sort]').forEach((th) => th.onclick = () => {
      const k = th.dataset.sort;
      if (S.filters.sort === k) S.filters.dir *= -1; else { S.filters.sort = k; S.filters.dir = -1; }
      draw();
    });
  };
  const bind = (id, key, ev = 'change') => $('#' + id).addEventListener(ev, (e) => { S.filters[key] = e.target.value; draw(); });
  bind('fq', 'q', 'input'); bind('fside', 'side'); bind('fres', 'result'); bind('fsetup', 'setup'); bind('ftag', 'tag'); bind('fsrc', 'source'); bind('ffrom', 'from'); bind('fto', 'to');
  $('#freset').onclick = () => { Object.assign(S.filters, { q: '', side: '', result: '', setup: '', tag: '', source: '', from: '', to: '' }); route(); };
  draw();
}

// ====================== journal form (shared) ======================
function journalFormHTML(o, compact = false) {
  const s = S.settings;
  const chips = (list, sel, field, red = false) => list.map((x) => `<span class="chip ${red ? 'red' : ''} ${(sel || []).includes(x) ? 'on' : ''}" data-chip="${field}" data-v="${esc(x)}">${esc(x)}</span>`).join('');
  const setups = [...new Set([...(s.setups || []), o.setup].filter(Boolean))];
  return `<div class="grid" style="gap:12px">
    <div class="grid g3">
      <label class="f">Setup<select data-f="setup"><option value="">—</option>${setups.map((x) => `<option ${o.setup === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label class="f">Interwał<select data-f="timeframe"><option value="">—</option>${['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '1D', '1W'].map((x) => `<option ${o.timeframe === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label class="f">Ocena wykonania<span class="stars" data-stars>${[1, 2, 3, 4, 5].map((i) => `<span data-i="${i}" class="${(o.rating || 0) >= i ? 'on' : ''}">★</span>`).join('')}</span></label>
    </div>
    <div class="grid g3">
      <label class="f">Stop loss${o.autoStopLoss && !o.stopLoss ? ` <span class="dim">(z Bybit: ${fmtPrice(o.autoStopLoss)})</span>` : ''}<input type="number" step="any" data-f="stopLoss" data-num value="${o.stopLoss ?? ''}" placeholder="${o.autoStopLoss || ''}"></label>
      <label class="f">Take profit<input type="number" step="any" data-f="takeProfit" data-num value="${o.takeProfit ?? ''}" placeholder="${o.autoTakeProfit || ''}"></label>
      <label class="f">Ryzyko $ (→ R)<input type="number" step="any" data-f="risk" data-num value="${o.risk ?? ''}" placeholder="auto z SL"></label>
    </div>
    <label class="f">${compact ? 'Plan / teza trejdu' : 'Opis trejdu'} <textarea data-f="notes" rows="${compact ? 4 : 7}" placeholder="${compact ? 'Dlaczego wchodzę? Gdzie invalidacja? Jaki cel?' : 'Teza, kontekst rynku, co się wydarzyło, jak zarządzałeś pozycją…'}">${esc(o.notes || '')}</textarea></label>
    <div class="f"><span class="muted" style="font-size:12px">Emocje</span><div class="list-edit">${chips(s.emotions || [], o.emotions, 'emotions')}</div></div>
    <div class="f"><span class="muted" style="font-size:12px">Błędy</span><div class="list-edit">${chips(s.mistakes || [], o.mistakes, 'mistakes', true)}</div></div>
    <div class="f"><span class="muted" style="font-size:12px">Tagi</span><div class="list-edit" data-tags>${(o.tags || []).map((x) => `<span class="chip on" data-tag="${esc(x)}">#${esc(x)} <span class="x">×</span></span>`).join('')}<input type="text" data-taginput placeholder="+ tag (Enter)" style="width:130px;padding:3px 8px;border-radius:20px"></div></div>
    ${compact ? '' : `<div class="grid g2">
      <label class="f">Zgodnie z planem?<select data-f="followedPlan"><option value="">—</option><option value="yes" ${o.followedPlan === 'yes' ? 'selected' : ''}>Tak</option><option value="partial" ${o.followedPlan === 'partial' ? 'selected' : ''}>Częściowo</option><option value="no" ${o.followedPlan === 'no' ? 'selected' : ''}>Nie</option></select></label>
      <label class="f">Powód wyjścia<select data-f="exitReason"><option value="">—</option>${['TP', 'SL', 'Ręcznie – plan', 'Ręcznie – emocje', 'Trailing', 'Breakeven', 'Likwidacja'].map((x) => `<option ${o.exitReason === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    </div>
    <label class="f">Lekcja / wnioski<textarea data-f="lesson" rows="3" placeholder="Co zrobię następnym razem inaczej?">${esc(o.lesson || '')}</textarea></label>`}
    <span class="save-ind" data-saveind></span>
  </div>`;
}

function bindJournalForm(root, o, saveFn) {
  const ind = root.querySelector('[data-saveind]');
  let pending = {};
  const flush = debounce(async () => {
    const p = pending; pending = {};
    ind.textContent = 'Zapisywanie…';
    try { await saveFn(p); ind.textContent = '✓ Zapisano ' + new Date().toLocaleTimeString('pl-PL'); } catch (e) { ind.textContent = '⚠ ' + e.message; }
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
      const v = tagInput.value.trim().replace(/^#/, '');
      o.tags = [...new Set([...(o.tags || []), v])];
      tagInput.value = '';
      queue('tags', o.tags); redrawTags();
    }
  });
}

// ====================== screenshots (shared) ======================
function shotsHTML() {
  return `<div class="shots" data-shots></div>
    <div class="drop" data-drop style="margin-top:10px">📷 Przeciągnij zdjęcie, <b>wklej Ctrl+V</b> albo kliknij, aby wybrać<input type="file" accept="image/*" multiple hidden data-file></div>
    <div class="row" style="margin-top:8px"><input type="text" data-url placeholder="Link do snapshotu TradingView (tradingview.com/x/…) lub obrazka" style="flex:1"><button class="btn sm" data-urlbtn>Dodaj link</button></div>`;
}
function bindShots(root, o, type, id) {
  const box = root.querySelector('[data-shots]');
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

// ====================== trade drawer ======================
let drawerState = null;
function closeDrawer() {
  if (!drawerState) return;
  drawerState.cleanup.forEach((f) => f());
  drawerState.el.remove();
  document.removeEventListener('keydown', drawerState.key);
  drawerState = null;
  rerender();
}

async function openTrade(id, navList) {
  if (drawerState) { drawerState.cleanup.forEach((f) => f()); drawerState.el.remove(); document.removeEventListener('keydown', drawerState.key); drawerState = null; }
  const t = S.trades.find((x) => x.id === id);
  if (!t) return;
  navList = navList || S.trades.slice().sort((a, b) => b.closedAt - a.closedAt).map((x) => x.id);
  const pos = navList.indexOf(id);
  const ov = document.createElement('div');
  ov.className = 'overlay';
  const r = rOf(t);
  const roe = t.entryValue && t.leverage ? (t.pnl / (t.entryValue / t.leverage)) * 100 : null;
  const pricePct = t.entryPrice ? ((t.exitPrice - t.entryPrice) / t.entryPrice) * 100 * (t.side === 'Short' ? -1 : 1) : null;
  ov.innerHTML = `<div class="drawer">
    <div class="dh">
      <button class="btn ghost" data-close title="Zamknij (Esc)">✕</button>
      <span class="title">${esc(t.symbol)}</span><span class="pill ${String(t.side).toLowerCase()}">${t.side}</span>
      ${t.leverage ? `<span class="pill tag">${fmtNum(t.leverage, 0)}x</span>` : ''}
      <span class="num ${cls(t.pnl)}" style="font-size:20px;font-weight:700">${fmtMoney(t.pnl)} <span style="font-size:13px">${S.settings.currency || ''}</span></span>
      ${r !== null ? `<span class="num ${cls(r)}" style="font-weight:650">${fmtNum(r)}R</span>` : ''}
      <span class="spacer" style="flex:1"></span>
      <button class="btn ghost" data-fav title="Ulubiony">${t.favorite ? '★' : '☆'}</button>
      <button class="btn ghost" data-prev ${pos <= 0 ? 'disabled' : ''} title="Poprzedni (←)">‹</button>
      <span class="muted" style="font-size:12px">${pos + 1}/${navList.length}</span>
      <button class="btn ghost" data-next ${pos >= navList.length - 1 ? 'disabled' : ''} title="Następny (→)">›</button>
      <button class="btn ghost danger" data-delete title="Usuń trejd">🗑</button>
    </div>
    <div class="db">
      <div class="grid" style="gap:16px;align-content:start">
        <div class="card" style="padding:12px">
          <div class="row" style="margin-bottom:8px">
            <div class="seg" data-ivs></div>
            <span class="muted" style="font-size:12px" data-chartinfo></span>
            <button class="btn sm" data-snap style="margin-left:auto" title="Zapisz aktualny widok wykresu jako zdjęcie do trejdu">📸 Zapisz wykres jako zdjęcie</button>
          </div>
          <div class="chart-box" style="height:420px" data-chart></div>
        </div>
        <div class="card">
          <div class="stats-list">
            <div><div class="l">Wejście</div><div class="v">${fmtPrice(t.entryPrice)}</div></div>
            <div><div class="l">Wyjście</div><div class="v">${fmtPrice(t.exitPrice)}</div></div>
            <div><div class="l">Ruch ceny</div><div class="v ${cls(pricePct)}">${fmtPct(pricePct, 2)}</div></div>
            <div><div class="l">Ilość</div><div class="v">${fmtQty(t.qty)}</div></div>
            <div><div class="l">Wartość pozycji</div><div class="v">${t.entryValue ? fmtMoney(t.entryValue, false) : '—'}</div></div>
            <div><div class="l">ROE</div><div class="v ${cls(roe)}">${fmtPct(roe)}</div></div>
            <div><div class="l">Otwarcie</div><div class="v" style="font-size:12px">${fmtDate(t.openedAt)}</div></div>
            <div><div class="l">Zamknięcie</div><div class="v" style="font-size:12px">${fmtDate(t.closedAt)}</div></div>
            <div><div class="l">Czas trwania</div><div class="v">${t.openedAt ? fmtDur(t.closedAt - t.openedAt) : '—'}</div></div>
            <div><div class="l">Opłaty</div><div class="v neg">${t.fees ? fmtMoney(-Math.abs(t.fees)) : '—'}</div></div>
            <div><div class="l">Funding</div><div class="v ${cls(-t.funding)}">${t.funding ? fmtMoney(-t.funding) : '—'}</div></div>
            <div><div class="l">Ryzyko</div><div class="v">${riskOf(t) ? fmtMoney(riskOf(t), false) : '—'}</div></div>
            <div><div class="l">MFE (max zysk)</div><div class="v pos" data-mfe>${t.mfe !== undefined ? fmtMoney(t.mfe) : '…'}</div></div>
            <div><div class="l">MAE (max obsunięcie)</div><div class="v neg" data-mae>${t.mae !== undefined ? fmtMoney(t.mae) : '…'}</div></div>
            <div><div class="l">Efektywność wyjścia</div><div class="v" data-eff>—</div></div>
          </div>
          ${t.source === 'manual' ? '<div style="margin-top:12px"><button class="btn sm" data-editmanual>✎ Edytuj dane trejdu</button></div>' : ''}
          ${!t.openedAt && t.source === 'bybit' ? `<div class="hint" style="margin-top:12px">Brak czasu otwarcia (pozycja otwarta przed zakresem historii). Ustaw ręcznie: <input type="datetime-local" data-openedat style="width:auto"></div>` : ''}
        </div>
        ${t.fills?.length > 1 ? `<div class="card"><h3>Częściowe zamknięcia (${t.fills.length})</h3><table class="tbl"><thead><tr><th>Czas</th><th class="r">Ilość</th><th class="r">Cena wyjścia</th><th class="r">PnL</th><th>Typ</th></tr></thead><tbody>
          ${t.fills.map((f) => `<tr><td class="muted">${fmtDate(f.time)}</td><td class="r num">${fmtQty(f.qty)}</td><td class="r num">${fmtPrice(f.exitPrice)}</td><td class="r num ${cls(f.pnl)}">${fmtMoney(f.pnl)}</td><td class="muted">${esc(f.orderType || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <div class="card"><h3>Zdjęcia wykresu <span class="right muted" style="font-size:12px">Ctrl+V wkleja screena</span></h3>${shotsHTML()}</div>
      </div>
      <div class="card" style="align-self:start;position:sticky;top:76px"><h3>Dziennik</h3><div data-jform>${journalFormHTML(t)}</div></div>
    </div>
  </div>`;
  document.body.appendChild(ov);
  const cleanup = [];
  const key = (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) { if (e.key === 'Escape') document.activeElement.blur(); return; }
    if (e.key === 'Escape') closeDrawer();
    if (e.key === 'ArrowLeft' && pos > 0) openTrade(navList[pos - 1], navList);
    if (e.key === 'ArrowRight' && pos < navList.length - 1) openTrade(navList[pos + 1], navList);
  };
  document.addEventListener('keydown', key);
  drawerState = { el: ov, key, cleanup };
  ov.onclick = (e) => { if (e.target === ov) closeDrawer(); };
  $('[data-close]', ov).onclick = closeDrawer;
  $('[data-prev]', ov).onclick = () => openTrade(navList[pos - 1], navList);
  $('[data-next]', ov).onclick = () => openTrade(navList[pos + 1], navList);
  $('[data-fav]', ov).onclick = async (e) => { t.favorite = !t.favorite; e.target.textContent = t.favorite ? '★' : '☆'; await api('/api/trades/' + t.id, { method: 'PUT', body: { favorite: t.favorite } }); };
  $('[data-delete]', ov).onclick = async () => {
    if (!confirm(`Usunąć trejd ${t.symbol} ${fmtMoney(t.pnl)}? Tej operacji nie można cofnąć.`)) return;
    await api('/api/trades/' + t.id, { method: 'DELETE' });
    S.trades = S.trades.filter((x) => x.id !== t.id);
    closeDrawer();
  };
  const em = $('[data-editmanual]', ov); if (em) em.onclick = () => manualTradeModal(t);
  const oa = $('[data-openedat]', ov); if (oa) oa.onchange = async () => { t.openedAt = fromLocalInput(oa.value); await api('/api/trades/' + t.id, { method: 'PUT', body: { openedAt: t.openedAt } }); openTrade(t.id, navList); };

  const jf = $('[data-jform]', ov);
  bindJournalForm(jf, t, (patch) => api('/api/trades/' + t.id, { method: 'PUT', body: patch }));
  const shots = bindShots(ov, t, 'trade', t.id);
  cleanup.push(() => ov._cleanupPaste && ov._cleanupPaste());

  // wykres świecowy trejdu
  const chartEl = $('[data-chart]', ov);
  const chart = LC.createChart(chartEl, chartOpts(chartEl, { localization: { locale: 'pl-PL', priceFormatter: (p) => fmtPrice(p) }, rightPriceScale: { borderColor: cssVar('--line'), scaleMargins: { top: 0.08, bottom: 0.2 } } }));
  const ro = new ResizeObserver(() => chart.applyOptions({ width: chartEl.clientWidth }));
  ro.observe(chartEl);
  cleanup.push(() => { ro.disconnect(); chart.remove(); });
  const candles = chart.addCandlestickSeries({ upColor: cssVar('--green'), downColor: cssVar('--red'), borderVisible: false, wickUpColor: cssVar('--green'), wickDownColor: cssVar('--red') });
  const vol = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', color: 'rgba(138,147,168,.25)' });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });

  const IVS = [['1', '1m'], ['5', '5m'], ['15', '15m'], ['60', '1h'], ['240', '4h'], ['D', '1D']];
  const ivMin = (iv) => (iv === 'D' ? 1440 : Number(iv));
  const opened = t.openedAt || t.closedAt - 4 * 3600e3;
  const dur = Math.max(t.closedAt - opened, 5 * 60e3);
  const auto = ['1', '3', '5', '15', '30', '60', '120', '240', 'D'].find((iv) => dur / (ivMin(iv) * 60e3) <= 120) || 'D';
  let iv = store.get('chartIv_' + t.id, auto);
  const ivBox = $('[data-ivs]', ov);
  const drawIvs = () => { ivBox.innerHTML = [...IVS.filter(([k]) => k !== auto), [auto, (IVS.find(([k]) => k === auto) || [0, auto + 'm'])[1] + ' auto']].sort((a, b) => ivMin(a[0]) - ivMin(b[0])).map(([k, l]) => `<button data-k="${k}" class="${iv === k ? 'on' : ''}">${l}</button>`).join(''); };
  drawIvs();
  ivBox.onclick = (e) => { if (e.target.dataset.k) { iv = e.target.dataset.k; store.set('chartIv_' + t.id, iv); drawIvs(); loadKlines(); } };

  async function loadKlines() {
    const m = ivMin(iv) * 60e3;
    const pad = Math.max(dur * 1.2, 60 * m);
    const start = Math.floor(opened - pad);
    const end = Math.min(Date.now(), Math.ceil(t.closedAt + Math.max(dur * 0.8, 40 * m)));
    const startCapped = Math.max(start, end - 990 * m);
    $('[data-chartinfo]', ov).textContent = 'Ładowanie świec…';
    try {
      const data = await api(`/api/kline?category=${t.category || 'linear'}&symbol=${encodeURIComponent(t.symbol)}&interval=${iv}&start=${startCapped}&end=${end}`);
      if (!data.length) throw new Error('brak danych');
      const shifted = data.map((k) => ({ ...k, time: k.time - new Date(k.time * 1000).getTimezoneOffset() * 60 }));
      candles.setData(shifted);
      vol.setData(shifted.map((k) => ({ time: k.time, value: k.volume, color: k.close >= k.open ? 'rgba(34,197,94,.25)' : 'rgba(244,63,94,.25)' })));
      const snap = (ms) => { const s = localSec(ms); let best = shifted[0].time; for (const k of shifted) if (k.time <= s) best = k.time; return best; };
      const markers = [];
      const isLong = t.side === 'Long';
      if (t.openedAt) markers.push({ time: snap(t.openedAt), position: isLong ? 'belowBar' : 'aboveBar', color: cssVar('--blue') || '#3b82f6', shape: isLong ? 'arrowUp' : 'arrowDown', text: `${isLong ? 'BUY' : 'SELL'} ${fmtPrice(t.entryPrice)}` });
      const fills = t.fills?.length ? t.fills : [{ time: t.closedAt, exitPrice: t.exitPrice, pnl: t.pnl }];
      for (const f of fills) markers.push({ time: snap(f.time), position: isLong ? 'aboveBar' : 'belowBar', color: f.pnl >= 0 ? cssVar('--green') : cssVar('--red'), shape: isLong ? 'arrowDown' : 'arrowUp', text: `EXIT ${fmtPrice(f.exitPrice)}` });
      markers.sort((a, b) => a.time - b.time);
      candles.setMarkers(markers);
      (candles._lines || []).forEach((l) => candles.removePriceLine(l));
      candles._lines = [];
      const addLine = (price, color, title, style = 2) => price && candles._lines.push(candles.createPriceLine({ price: Number(price), color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
      addLine(t.entryPrice, '#3b82f6', 'Entry');
      addLine(t.stopLoss, cssVar('--red'), 'SL');
      addLine(t.takeProfit, cssVar('--green'), 'TP');
      chart.timeScale().fitContent();

      // MFE / MAE
      if (t.openedAt && t.entryPrice && t.qty && t.category !== 'inverse') {
        const a = localSec(t.openedAt), b = localSec(t.closedAt);
        const inside = shifted.filter((k) => k.time + ivMin(iv) * 60 > a && k.time <= b);
        if (inside.length) {
          const hi = Math.max(...inside.map((k) => k.high)), lo = Math.min(...inside.map((k) => k.low));
          const mfe = (isLong ? hi - t.entryPrice : t.entryPrice - lo) * t.qty;
          const mae = (isLong ? lo - t.entryPrice : t.entryPrice - hi) * t.qty;
          $('[data-mfe]', ov).textContent = fmtMoney(mfe);
          $('[data-mae]', ov).textContent = fmtMoney(mae);
          const eff = mfe > 0 ? (t.pnl / mfe) * 100 : null;
          $('[data-eff]', ov).innerHTML = eff === null ? '—' : `<span class="${cls(eff)}">${fmtPct(eff, 0)}</span>`;
          if (ivMin(iv) <= 15 && (Math.abs((t.mfe ?? 0) - mfe) > 1e-6 || Math.abs((t.mae ?? 0) - mae) > 1e-6)) {
            t.mfe = +mfe.toFixed(4); t.mae = +mae.toFixed(4);
            api('/api/trades/' + t.id, { method: 'PUT', body: { mfe: t.mfe, mae: t.mae } }).catch(() => {});
          }
        }
      }
      $('[data-chartinfo]', ov).textContent = `${t.category || 'linear'} · ${data.length} świec`;
    } catch (e) {
      $('[data-chartinfo]', ov).textContent = 'Nie udało się pobrać świec: ' + e.message;
    }
  }
  loadKlines();

  $('[data-snap]', ov).onclick = async () => {
    const canvas = chart.takeScreenshot();
    // dorysuj nagłówek z informacją o trejdzie
    const out = document.createElement('canvas');
    out.width = canvas.width; out.height = canvas.height + 44;
    const ctx = out.getContext('2d');
    ctx.fillStyle = cssVar('--panel') || '#141924'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 44);
    ctx.font = 'bold 20px sans-serif'; ctx.fillStyle = cssVar('--text');
    ctx.fillText(`${t.symbol} ${t.side}  ${fmtMoney(t.pnl)}${r !== null ? '  ' + fmtNum(r) + 'R' : ''}`, 14, 29);
    ctx.font = '13px sans-serif'; ctx.fillStyle = cssVar('--muted');
    ctx.textAlign = 'right'; ctx.fillText(`${fmtDate(t.openedAt)} → ${fmtDate(t.closedAt)}`, out.width - 14, 28);
    out.toBlob((blob) => shots.upload([new File([blob], `${t.symbol}_${iv}.png`, { type: 'image/png' })], 'auto'), 'image/png');
  };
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
    try {
      let saved;
      if (existing) saved = await api('/api/trades/' + existing.id, { method: 'PUT', body: b });
      else saved = await api('/api/trades', { method: 'POST', body: b });
      const i = S.trades.findIndex((x) => x.id === saved.id);
      if (i >= 0) S.trades[i] = saved; else S.trades.push(saved);
      ov.remove();
      openTrade(saved.id);
    } catch (err) { toast('Błąd', err.message, 'err'); }
  };
}

// ====================== live positions ======================
function renderLive(el) {
  el.innerHTML = `<div class="row" style="margin-bottom:14px">
      <span class="status-dot" id="liveConn"></span>
      <span class="muted" id="liveErr" style="font-size:12px"></span>
      <button class="btn sm" id="liveRefresh" style="margin-left:auto">↻ Odśwież</button>
    </div>
    <div class="kpis" id="liveWallet"></div>
    <div class="positions" id="livePos"></div>
    <div class="card" style="margin-top:16px"><h3>Ostatnie egzekucje (sesja)</h3><div id="liveExec" class="muted" style="font-size:13px">Brak w tej sesji</div></div>`;
  $('#liveRefresh').onclick = async () => { try { const r = await api('/api/live/refresh', { method: 'POST' }); S.positions = r.positions; S.wallet = r.wallet; liveUpdate(); toast('Odświeżono', '', 'ok', 1500); } catch (e) { toast('Błąd', e.message, 'err'); } };
  liveBuilt = '';
  liveUpdate();
  drawExecLog();
}
let liveBuilt = '';
let lastUpnl = {};
function liveUpdate() {
  updateTopbar();
  const box = $('#livePos');
  if (!box) return;
  const c = S.conn;
  const ce = $('#liveConn');
  ce.className = 'status-dot ' + (c.private === 'live' ? 'live' : c.private === 'error' ? 'err' : c.private === 'off' ? '' : 'warn');
  ce.textContent = c.private === 'live' ? 'Połączono z Bybit (WebSocket live)' : c.private === 'off' ? 'Live tracking wyłączony' : c.private === 'error' ? 'Błąd połączenia' : 'Łączenie…';
  $('#liveErr').textContent = c.error || '';
  const w = S.wallet;
  $('#liveWallet').innerHTML = w ? kpi('Equity', fmtMoney(w.totalEquity, false), w.accountType) + kpi('Saldo portfela', fmtMoney(w.walletBalance, false)) + kpi('Dostępne', fmtMoney(w.availableBalance, false)) +
    kpi('Niezrealizowany PnL', fmtMoney(S.positions.reduce((s, p) => s + p.unrealisedPnl, 0)), `${S.positions.length} pozycji`, cls(S.positions.reduce((s, p) => s + p.unrealisedPnl, 0))) +
    kpi('Margin w użyciu', fmtMoney(w.initialMargin, false), w.totalEquity ? fmtPct((w.initialMargin / w.totalEquity) * 100) + ' equity' : '') : '';

  const keys = S.positions.map((p) => p.key).sort().join(',');
  if (!S.positions.length) {
    box.innerHTML = `<div class="card empty" style="grid-column:1/-1"><div class="big">🎯</div>${S.settings.hasKeys ? 'Brak otwartych pozycji. Gdy otworzysz pozycję na Bybit, pojawi się tu automatycznie — możesz od razu zapisać plan, SL i screeny. Po zamknięciu wszystko przejdzie do dziennika.' : 'Podłącz klucz API w <a href="#/settings">Ustawieniach</a>, aby śledzić pozycje na żywo.'}</div>`;
    liveBuilt = '';
    return;
  }
  if (keys !== liveBuilt) {
    box.querySelectorAll('.pos-card').forEach((c) => c._cleanupPaste && c._cleanupPaste());
    box.innerHTML = '';
    for (const p of S.positions) {
      const d = S.drafts[p.key] || { key: p.key, screenshots: [], tags: [], mistakes: [], emotions: [] };
      S.drafts[p.key] = d;
      const card = document.createElement('div');
      card.className = 'pos-card'; card.dataset.key = p.key;
      card.innerHTML = `<div class="head">
          <div><div class="sym">${esc(p.symbol)} <span class="pill ${p.side.toLowerCase()}">${p.side} ${fmtNum(p.leverage, 0)}x</span></div><div class="muted" style="font-size:12px">otwarta ${d.openedAt ? ago(d.openedAt) : ''}</div></div>
          <div class="upnl"><div class="v" data-u></div><div class="muted" style="font-size:12px" data-roe></div></div>
        </div>
        <div class="metrics">
          <div><div class="l">Wielkość</div><div class="v" data-m="size"></div></div>
          <div><div class="l">Wejście</div><div class="v" data-m="entry"></div></div>
          <div><div class="l">Mark</div><div class="v" data-m="mark"></div></div>
          <div><div class="l">Likwidacja</div><div class="v neg" data-m="liq"></div></div>
          <div><div class="l">Wartość</div><div class="v" data-m="value"></div></div>
          <div><div class="l">Stop loss</div><div class="v" data-m="sl"></div></div>
          <div><div class="l">Take profit</div><div class="v" data-m="tp"></div></div>
          <div><div class="l">Ryzyko → R</div><div class="v" data-m="r"></div></div>
        </div>
        <div class="body">
          <div class="riskbar" data-bar title="SL ← cena → TP"></div>
          <div class="muted" style="font-size:12px" data-peak></div>
          <details open><summary style="cursor:pointer;font-weight:600;margin-bottom:10px">📝 Plan i notatki (przejdą do dziennika po zamknięciu)</summary>
            <div data-jform>${journalFormHTML(d, true)}</div>
            <div style="margin-top:12px">${shotsHTML()}</div>
          </details>
        </div>`;
      box.appendChild(card);
      bindJournalForm(card.querySelector('[data-jform]'), d, (patch) => api('/api/drafts/' + encodeURIComponent(p.key), { method: 'PUT', body: patch }));
      bindShots(card, d, 'draft', p.key);
    }
    liveBuilt = keys;
  }
  for (const p of S.positions) {
    const card = box.querySelector(`.pos-card[data-key="${CSS.escape(p.key)}"]`);
    if (!card) continue;
    const d = S.drafts[p.key] || {};
    const u = card.querySelector('[data-u]');
    u.textContent = fmtMoney(p.unrealisedPnl);
    u.className = 'v ' + cls(p.unrealisedPnl);
    const prev = lastUpnl[p.key];
    if (prev !== undefined && prev !== p.unrealisedPnl) { u.classList.remove('flash-up', 'flash-down'); void u.offsetWidth; u.classList.add(p.unrealisedPnl > prev ? 'flash-up' : 'flash-down'); }
    lastUpnl[p.key] = p.unrealisedPnl;
    const margin = p.positionIM || (p.leverage ? (p.entryPrice * p.size) / p.leverage : 0);
    card.querySelector('[data-roe]').textContent = margin ? 'ROE ' + fmtPct((p.unrealisedPnl / margin) * 100, 2) : '';
    const set = (k, v) => { const e = card.querySelector(`[data-m="${k}"]`); if (e) e.innerHTML = v; };
    set('size', fmtQty(p.size));
    set('entry', fmtPrice(p.entryPrice));
    set('mark', fmtPrice(p.markPrice));
    set('liq', p.liqPrice ? fmtPrice(p.liqPrice) : '—');
    set('value', fmtMoney(p.positionValue, false));
    const sl = p.stopLoss || d.stopLoss, tp = p.takeProfit || d.takeProfit;
    const dist = (x) => p.markPrice ? ` <span class="dim" style="font-size:11px">${fmtPct(((x - p.markPrice) / p.markPrice) * 100, 2)}</span>` : '';
    set('sl', sl ? fmtPrice(sl) + dist(sl) : '<span class="neg">brak!</span>');
    set('tp', tp ? fmtPrice(tp) + dist(tp) : '—');
    const risk = d.risk || (sl ? Math.abs(p.entryPrice - sl) * p.size : null);
    set('r', risk ? `${fmtMoney(risk, false)} → <span class="${cls(p.unrealisedPnl)}">${fmtNum(p.unrealisedPnl / risk)}R</span>` : '—');
    // pasek SL – cena – TP
    const bar = card.querySelector('[data-bar]');
    if (sl && tp && p.markPrice) {
      const lo = Math.min(sl, tp), hi = Math.max(sl, tp);
      const pct = (x) => Math.max(0, Math.min(100, ((x - lo) / (hi - lo)) * 100));
      const e = pct(p.entryPrice), m = pct(p.markPrice);
      const slLeft = sl < tp;
      bar.innerHTML = `<i style="left:${slLeft ? 0 : e}%;width:${slLeft ? e : 100 - e}%;background:var(--red-bg)"></i><i style="left:${slLeft ? e : 0}%;width:${slLeft ? 100 - e : e}%;background:var(--green-bg)"></i>
        <i style="left:calc(${e}% - 1px);width:2px;background:#3b82f6"></i><i style="left:calc(${m}% - 2px);width:4px;border-radius:2px;background:var(--text)"></i>`;
      bar.classList.remove('hidden');
    } else bar.classList.add('hidden');
    card.querySelector('[data-peak]').textContent = d.maxUpnl !== undefined ? `Szczyt uPnL: ${fmtMoney(d.maxUpnl)} · dołek: ${fmtMoney(d.minUpnl)}` : '';
  }
}
const execLog = [];
function drawExecLog() {
  const el = $('#liveExec'); if (!el || !execLog.length) return;
  el.innerHTML = `<table class="tbl"><tbody>${execLog.slice(0, 15).map((e) => `<tr><td class="muted">${new Date(e.time).toLocaleTimeString('pl-PL')}</td><td class="sym">${esc(e.symbol)}</td><td><span class="pill ${e.side === 'Buy' ? 'long' : 'short'}">${e.side}</span></td><td class="r num">${fmtQty(e.qty)}</td><td class="r num">@ ${fmtPrice(e.price)}</td><td class="muted">${esc(e.type)}${e.closedSize ? ' · zamyka' : ''}</td></tr>`).join('')}</tbody></table>`;
}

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
      location.hash = '#/journal';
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
      <div class="card settings-section"><h3>Połączenie z Bybit</h3>
        <div class="grid" style="gap:12px">
          <div class="hint">Utwórz klucz na <a href="https://www.bybit.com/app/user/api-management" target="_blank" rel="noopener">bybit.com → API Management</a>: typ <b>System-generated</b>, uprawnienia <b>Read-Only</b> (zaznacz Contract / Unified Trading – Orders & Positions oraz Wallet). <b>Nie ustawiaj ograniczenia IP</b>. Klucz zostaje tylko w tej przeglądarce (IndexedDB na Twoim urządzeniu).</div>
          <label class="f">API Key ${s.hasKeys ? `<span class="pos">✓ zapisany (${esc(s.apiKeyMasked)})</span>` : ''}<input type="text" id="apiKey" placeholder="${s.hasKeys ? 'zostaw puste, aby nie zmieniać' : 'API Key'}" autocomplete="off"></label>
          <label class="f">API Secret<input type="password" id="apiSecret" placeholder="${s.hasKeys ? '••••••••' : 'API Secret'}" autocomplete="new-password"></label>
          <div class="grid g2">
            <label class="f">Sieć<select id="network">
              <option value="mainnet" ${s.network === 'mainnet' ? 'selected' : ''}>Mainnet (api.bybit.com)</option>
              <option value="bytick" ${s.network === 'bytick' ? 'selected' : ''}>Mainnet – bytick.com (alternatywny)</option>
              <option value="demo" ${s.network === 'demo' ? 'selected' : ''}>Demo trading</option>
              <option value="testnet" ${s.network === 'testnet' ? 'selected' : ''}>Testnet</option>
              <option value="custom" ${s.network === 'custom' ? 'selected' : ''}>Własny URL REST</option></select></label>
            <label class="f">Własny URL (opcjonalnie)<input type="text" id="customRestUrl" value="${esc(s.customRestUrl || '')}" placeholder="https://api.bybit.nl"></label>
          </div>
          <div class="f"><span class="muted" style="font-size:12px">Rynki do importu</span><div class="row">
            <label class="toggle"><input type="checkbox" data-cat="linear" ${s.categories?.includes('linear') ? 'checked' : ''}> USDT/USDC Perpetual</label>
            <label class="toggle"><input type="checkbox" data-cat="inverse" ${s.categories?.includes('inverse') ? 'checked' : ''}> Inverse</label></div></div>
          <div class="row"><button class="btn primary" id="saveKeys">Zapisz</button><button class="btn" id="testKeys">Testuj połączenie</button>${s.hasKeys ? '<button class="btn ghost danger" id="clearKeys">Usuń klucze</button>' : ''}</div>
          <div id="testRes" class="hint"></div>
        </div>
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
  const cats = () => $$('[data-cat]').filter((c) => c.checked).map((c) => c.dataset.cat);
  $('#saveKeys').onclick = async () => {
    const patch = { network: $('#network').value, customRestUrl: $('#customRestUrl').value, categories: cats().length ? cats() : ['linear'] };
    if ($('#apiKey').value.trim()) patch.apiKey = $('#apiKey').value.trim();
    if ($('#apiSecret').value.trim()) patch.apiSecret = $('#apiSecret').value.trim();
    const firstTime = !S.settings.hasKeys && patch.apiKey;
    if (await saveSettings(patch)) {
      route();
      if (firstTime) { toast('Klucze zapisane', 'Uruchamiam pełny import historii…', 'ok'); startSync(true); }
    }
  };
  $('#testKeys').onclick = async () => {
    const out = $('#testRes');
    out.innerHTML = 'Testowanie…';
    try {
      const r = await api('/api/bybit/test', { method: 'POST' });
      out.innerHTML = `<span class="pos">✓ Połączono</span> (${esc(r.transport)}) · UID ${esc(r.uid)} · ${r.readOnly ? '<span class="pos">Read-Only ✓</span>' : '<span class="neg">⚠ klucz ma uprawnienia do handlu – zalecany Read-Only</span>'}${r.equity !== null ? ` · equity ${fmtMoney(r.equity, false)}` : ''}${r.expiredAt ? ` · wygasa ${fmtDate(new Date(r.expiredAt).getTime(), false)}` : ''}`;
    } catch (e) { out.innerHTML = `<span class="neg">✗ ${esc(e.message)}</span>`; }
  };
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
  const ck = $('#clearKeys'); if (ck) ck.onclick = async () => { if (confirm('Usunąć zapisane klucze API?')) { await saveSettings({ clearKeys: true }, 'Usunięto klucze'); route(); } };
  $('#saveAuto').onclick = () => saveSettings({ liveTracking: $('#liveTracking').checked, mergePartials: $('#mergePartials').checked, notifications: $('#notifications').checked, autoSyncMinutes: Number($('#autoSyncMinutes').value), historyDays: Number($('#historyDays').value) });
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

// ====================== topbar / sync / SSE ======================
function updateTopbar() {
  const w = S.wallet;
  const upnl = S.positions.reduce((s, p) => s + p.unrealisedPnl, 0);
  const today = S.trades.filter((t) => dayKey(t.closedAt) === dayKey(Date.now())).reduce((s, t) => s + net(t), 0);
  $('#walletChip').innerHTML = (w ? `<div>Equity<b>${fmtMoney(w.totalEquity, false)}</b></div>` : '') +
    (S.positions.length ? `<div>uPnL<b class="${cls(upnl)}">${fmtMoney(upnl)}</b></div>` : '') +
    `<div>Dziś<b class="${cls(today)}">${fmtMoney(today)}</b></div>`;
  const b = $('#posBadge');
  b.textContent = S.positions.length; b.classList.toggle('hidden', !S.positions.length);
  const c = S.conn;
  const dot = $('#connDot');
  dot.className = 'status-dot ' + (c.private === 'live' ? 'live' : c.private === 'error' ? 'err' : c.private === 'off' || !c.private ? '' : 'warn');
  dot.textContent = c.private === 'live' ? 'Bybit live' : c.private === 'off' || !c.private ? (S.settings.hasKeys ? 'live wyłączony' : 'nie połączono') : c.private === 'error' ? 'błąd połączenia' : 'łączenie…';
  dot.title = c.error || '';
  $('#lastSync').textContent = 'Sync: ' + ago(S.sync.lastRun || S.sync.lastSync);
  const sb = $('#syncBtn');
  sb.disabled = !!S.sync.running;
  sb.querySelector('svg').classList.toggle('spin', !!S.sync.running);
  sb.querySelector('span').textContent = S.sync.running ? `${Math.round((S.sync.progress || 0) * 100)}% ${S.sync.step || ''}` : 'Sync Bybit';
  $('#syncBar').style.width = S.sync.running ? `${(S.sync.progress || 0) * 100}%` : '0';
}

async function startSync(full = false) {
  if (!S.settings.hasKeys) { toast('Brak kluczy API', 'Dodaj klucz Bybit w ustawieniach', 'err', 4000, { label: 'Przejdź do ustawień', fn: () => (location.hash = '#/settings') }); return; }
  try { S.sync = await api('/api/sync', { method: 'POST', body: { full } }); updateTopbar(); } catch (e) { toast('Błąd synchronizacji', e.message, 'err'); }
}

async function loadTrades() {
  S.trades = await api('/api/trades');
  rerender();
  updateTopbar();
}

let syncWasRunning = false;
function connectStream() {
  Backend.subscribe((m) => {
    switch (m.type) {
      case 'hello':
        S.positions = m.data.positions; S.wallet = m.data.wallet; S.conn = m.data.conn; S.sync = { ...S.sync, ...m.data.sync };
        updateTopbar(); if (currentView === 'live') liveUpdate();
        break;
      case 'positions':
        S.positions = m.data;
        if (m.data.some((p) => !S.drafts[p.key] || !S.drafts[p.key].openedAt)) {
          api('/api/live').then((l) => { for (const [k, d] of Object.entries(l.drafts)) if (!S.drafts[k]?.openedAt) S.drafts[k] = d; if (currentView === 'live') { liveBuilt = ''; liveUpdate(); } }).catch(() => {});
        }
        if (currentView === 'live') liveUpdate(); else { updateTopbar(); renderDashPositions(); }
        break;
      case 'wallet': S.wallet = m.data; updateTopbar(); if (currentView === 'live') liveUpdate(); break;
      case 'conn': S.conn = m.data; updateTopbar(); if (currentView === 'live') liveUpdate(); break;
      case 'execution':
        execLog.unshift(...m.data.reverse());
        drawExecLog();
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
          loadTrades();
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
$('#themeBtn').onclick = () => { store.set('theme', store.get('theme', 'dark') === 'dark' ? 'light' : 'dark'); applyTheme(); route(); };
$('#syncBtn').onclick = () => startSync(false);
$('#addTradeBtn').onclick = () => manualTradeModal();

(async function init() {
  applyTheme();
  try {
    await Backend.init();
    const [settings, trades, live, sync] = await Promise.all([api('/api/settings'), api('/api/trades'), api('/api/live'), api('/api/sync')]);
    S.settings = settings; S.trades = trades; S.positions = live.positions; S.wallet = live.wallet; S.drafts = live.drafts; S.conn = live.conn; S.sync = sync;
  } catch (e) { toast('Nie można połączyć z serwerem', e.message, 'err', 10000); }
  if (!S.settings.hasKeys && !location.hash) location.hash = '#/settings';
  route();
  updateTopbar();
  connectStream();
  setInterval(updateTopbar, 30000);
  if (S.trades.length > 20 && Date.now() - (Backend.lastBackup || 0) > 14 * DAY) {
    setTimeout(() => toast('Zrób kopię zapasową', 'Dane są tylko w tej przeglądarce. Pobierz backup (zajmie chwilę).', '', 12000, { label: '⬇ Pobierz backup', fn: () => Backend.backup() }), 4000);
  }
  // odśwież szkice, gdy przybywa nowych pozycji
  setInterval(async () => { if (currentView === 'live') { const l = await api('/api/live').catch(() => null); if (l) { for (const [k, d] of Object.entries(l.drafts)) if (!S.drafts[k]) S.drafts[k] = d; } } }, 15000);
})();
