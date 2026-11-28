/* Wykres pozycji: świece + przeciągane poziomy (Entry / SL / TP / Inwalidacja) + narzędzia do rysowania.
 * Druga zakładka: oficjalny widget TradingView z pełnym zestawem narzędzi. */
'use strict';

const TC_TOOLS = [
  ['cursor', '<svg viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.5L10 19z" fill="currentColor"/></svg>', 'Kursor – przesuwanie i edycja (Esc)'],
  ['hline', '<svg viewBox="0 0 24 24"><path d="M3 12h18" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/></svg>', 'Poziom (linia pozioma)'],
  ['hray', '<svg viewBox="0 0 24 24"><path d="M6 12h15" stroke="currentColor" stroke-width="2"/><circle cx="6" cy="12" r="2.5" fill="currentColor"/></svg>', 'Promień poziomy (od świecy w prawo)'],
  ['trend', '<svg viewBox="0 0 24 24"><path d="M4 19L20 5" stroke="currentColor" stroke-width="2"/><circle cx="4" cy="19" r="2.2" fill="currentColor"/><circle cx="20" cy="5" r="2.2" fill="currentColor"/></svg>', 'Linia trendu'],
  ['ray', '<svg viewBox="0 0 24 24"><path d="M4 18L22 7" stroke="currentColor" stroke-width="2"/><circle cx="4" cy="18" r="2.2" fill="currentColor"/></svg>', 'Promień (linia przedłużona)'],
  ['rect', '<svg viewBox="0 0 24 24"><rect x="4" y="6" width="16" height="12" rx="1" stroke="currentColor" stroke-width="2" fill="none"/></svg>', 'Prostokąt / strefa'],
  ['fib', '<svg viewBox="0 0 24 24"><path d="M3 5h18M3 10h18M3 14h18M3 19h18" stroke="currentColor" stroke-width="1.6"/></svg>', 'Fibonacci retracement'],
  ['long', '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="8" fill="#22c55e" opacity=".7"/><rect x="4" y="12" width="16" height="7" fill="#f43f5e" opacity=".7"/></svg>', 'Pozycja Long (R:R)'],
  ['short', '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="7" fill="#f43f5e" opacity=".7"/><rect x="4" y="11" width="16" height="8" fill="#22c55e" opacity=".7"/></svg>', 'Pozycja Short (R:R)'],
  ['text', '<svg viewBox="0 0 24 24"><path d="M5 6h14M12 6v13" stroke="currentColor" stroke-width="2.2"/></svg>', 'Tekst / notatka na wykresie'],
];
const TC_COLORS = ['#f7a600', '#3b82f6', '#22c55e', '#f43f5e', '#a855f7', '#94a3b8'];
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];
const FIB_COLORS = ['#94a3b8', '#f43f5e', '#f7a600', '#22c55e', '#14b8a6', '#3b82f6', '#94a3b8', '#a855f7'];
let tvScriptP = null;

function TradeChart(root, o, opts) {
  // opts: { mode: 'trade'|'live', category, symbol, side, levels(): {entry, sl, tp, inv, slAuto, tpAuto},
  //         onLevel(field, value), onDrawings(list), onSnapshot(file), title() }
  const ivKey = 'tcIv_' + (opts.mode === 'live' ? 'live' : o.id);
  let iv = store.get(ivKey, null);
  let tab = store.get('tcTab', 'own');
  let tool = 'cursor', color = store.get('tcColor', TC_COLORS[0]);
  o.drawings = o.drawings || [];
  let selected = null, pending = null, drag = null, raf = 0, refreshT = 0, destroyed = false;
  let bars = [];
  const ivMin = (v) => (v === 'D' ? 1440 : Number(v));

  // automatyczny interwał dla zamkniętego trejdu
  const opened = o.openedAt || (o.closedAt ? o.closedAt - 4 * 3600e3 : Date.now());
  const dur = Math.max((o.closedAt || Date.now()) - opened, 5 * 60e3);
  const autoIv = opts.mode === 'live' ? '15' : (['1', '3', '5', '15', '30', '60', '120', '240', 'D'].find((v) => dur / (ivMin(v) * 60e3) <= 120) || 'D');
  if (!iv) iv = autoIv;
  const IVS = [['1', '1m'], ['5', '5m'], ['15', '15m'], ['60', '1h'], ['240', '4h'], ['D', '1D']];
  if (!IVS.some(([k]) => k === autoIv)) IVS.push([autoIv, ivMin(autoIv) >= 60 ? ivMin(autoIv) / 60 + 'h' : autoIv + 'm']);
  IVS.sort((a, b) => ivMin(a[0]) - ivMin(b[0]));

  root.innerHTML = `<div class="tc">
    <div class="tc-bar">
      <div class="seg" data-tabs><button data-tab="own">Wykres</button><button data-tab="tv">TradingView</button></div>
      <div class="seg" data-ivs>${IVS.map(([k, l]) => `<button data-k="${k}">${l}</button>`).join('')}</div>
      <span class="tc-info muted" data-info></span>
      <button type="button" class="btn sm ghost" data-tvopen style="margin-left:auto" title="Otwórz ten symbol na Twoim koncie TradingView (Twoje rysunki i układy)">TradingView ↗</button>
    </div>
    <div class="tc-main">
      <div class="tc-tools" data-tools>
        ${TC_TOOLS.map(([k, icon, title]) => `<button data-tool="${k}" title="${title}">${icon}</button>`).join('')}
        <span class="tc-sep"></span>
        <div class="tc-colors">${TC_COLORS.map((c) => `<button data-color="${c}" style="background:${c}" title="Kolor"></button>`).join('')}</div>
        <span class="tc-sep"></span>
        <button data-act="del" title="Usuń zaznaczony rysunek (Delete)"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" stroke="currentColor" stroke-width="1.8" fill="none"/></svg></button>
        <button data-act="clear" title="Usuń wszystkie rysunki"><svg viewBox="0 0 24 24"><path d="M4 4l16 16M20 4L4 20" stroke="currentColor" stroke-width="1.8"/></svg></button>
        <button data-act="fit" title="Dopasuj widok"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" stroke-width="1.8" fill="none"/></svg></button>
        <button data-act="pine" title="Kopiuj poziomy i rysunki do TradingView (skrypt Pine)"><svg viewBox="0 0 24 24"><path d="M3 17l5-9 4 6 3-4 6 7z" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linejoin="round"/></svg></button>
        <button data-act="snap" title="Zapisz wykres jako zdjęcie"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="12" cy="13" r="3.5" stroke="currentColor" stroke-width="1.8" fill="none"/></svg></button>
      </div>
      <div class="tc-own" data-own><div class="tc-chart" data-chart></div><canvas class="tc-ov" data-ov></canvas></div>
      <div class="tc-tv hidden" data-tvwrap><div class="tc-tvbox" data-tv></div></div>
    </div>
    <div class="tc-hint muted" data-hint></div>
  </div>`;
  const $r = (s) => root.querySelector(s);
  const chartEl = $r('[data-chart]'), host = $r('[data-own]'), ov = $r('[data-ov]');
  const ctx = ov.getContext('2d');

  // ---------- lightweight chart ----------
  const chart = LC.createChart(chartEl, chartOpts(chartEl, { rightPriceScale: { borderColor: cssVar('--line'), scaleMargins: { top: 0.08, bottom: 0.12 } } }));
  const candles = chart.addCandlestickSeries({ upColor: cssVar('--green'), downColor: cssVar('--red'), borderVisible: false, wickUpColor: cssVar('--green'), wickDownColor: cssVar('--red') });
  const ro = new ResizeObserver(() => { chart.applyOptions({ width: chartEl.clientWidth, height: chartEl.clientHeight }); sizeOverlay(); });
  ro.observe(chartEl);

  const lines = {};
  const LEVELS = {
    entry: { color: '#3b82f6', title: 'Entry', style: 0, drag: false },
    sl: { color: cssVar('--red'), title: 'SL', style: 0, drag: 'stopLoss' },
    tp: { color: cssVar('--green'), title: 'TP', style: 0, drag: 'takeProfit' },
    inv: { color: '#f97316', title: 'Inwalidacja', style: 2, drag: 'invalidation' },
    liq: { color: '#e11d48', title: 'Likwidacja', style: 1, drag: false },
  };
  const orderLines = {};
  function syncOrders() {
    const list = opts.orders ? opts.orders() : [];
    const seen = new Set();
    for (const od of list) {
      seen.add(od.id);
      let price = od.trigger || od.price;
      if (drag?.kind === 'order' && drag.id === od.id && drag.price) price = drag.price;
      if (!price) continue;
      const title = `${od.trigger ? (od.stopType || 'Stop').replace('Partial', '') : 'Limit'} ${od.side === 'Buy' ? 'Buy' : 'Sell'} ${fmtQty(od.qty)}`;
      const l = orderLines[od.id];
      if (!l) orderLines[od.id] = { od, price, title, line: candles.createPriceLine({ price, color: od.side === 'Buy' ? '#38bdf8' : '#c084fc', lineWidth: 1, lineStyle: 1, axisLabelVisible: true, title }) };
      else { l.od = od; if (l.price !== price || l.title !== title) { l.price = price; l.title = title; l.line.applyOptions({ price, title }); } }
    }
    for (const id of Object.keys(orderLines)) if (!seen.has(id)) { candles.removePriceLine(orderLines[id].line); delete orderLines[id]; }
  }
  function syncLevels() {
    const lv = opts.levels();
    for (const [k, def] of Object.entries(LEVELS)) {
      let price = Number(lv[k] || (k === 'sl' ? lv.slAuto : k === 'tp' ? lv.tpAuto : 0)) || 0;
      if (drag?.kind === 'level' && drag.key === k && drag.price) price = drag.price;
      const l = lines[k];
      if (!price) { if (l) { candles.removePriceLine(l.line); delete lines[k]; } continue; }
      if (!l) lines[k] = { price, line: candles.createPriceLine({ price, color: def.color, lineWidth: k === 'entry' ? 1 : 2, lineStyle: def.style, axisLabelVisible: true, title: def.title }) };
      else if (l.price !== price) { l.price = price; l.line.applyOptions({ price }); }
    }
  }

  // ---------- konwersje współrzędnych ----------
  const ts = () => chart.timeScale();
  const step = () => (bars.length > 1 ? bars[bars.length - 1].time - bars[bars.length - 2].time : ivMin(iv) * 60);
  const msToLocal = (ms) => localSec(ms);
  const localToMs = (sec) => sec * 1000 + new Date(sec * 1000).getTimezoneOffset() * 60000;
  function timeToX(ms) {
    if (!bars.length) return null;
    const t = msToLocal(ms), n = bars.length;
    let lg;
    if (t <= bars[0].time) lg = (t - bars[0].time) / step();
    else if (t >= bars[n - 1].time) lg = n - 1 + (t - bars[n - 1].time) / step();
    else {
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bars[m].time <= t) lo = m; else hi = m; }
      lg = lo + (t - bars[lo].time) / (bars[hi].time - bars[lo].time);
    }
    return ts().logicalToCoordinate(lg);
  }
  function xToTime(x) {
    const lg = ts().coordinateToLogical(x);
    if (lg === null || !bars.length) return null;
    const n = bars.length;
    let t;
    if (lg <= 0) t = bars[0].time + lg * step();
    else if (lg >= n - 1) t = bars[n - 1].time + (lg - (n - 1)) * step();
    else { const i = Math.floor(lg); t = bars[i].time + (lg - i) * (bars[i + 1].time - bars[i].time); }
    return localToMs(t);
  }
  const pToY = (p) => candles.priceToCoordinate(p);
  const yToP = (y) => candles.coordinateToPrice(y);
  const pane = () => ({ w: chartEl.clientWidth - chart.priceScale('right').width(), h: chartEl.clientHeight - ts().height() });

  function sizeOverlay() {
    const dpr = window.devicePixelRatio || 1;
    ov.width = chartEl.clientWidth * dpr; ov.height = chartEl.clientHeight * dpr;
    ov.style.width = chartEl.clientWidth + 'px'; ov.style.height = chartEl.clientHeight + 'px';
  }
  sizeOverlay();

  // ---------- rysowanie ----------
  const toXY = (pt) => ({ x: timeToX(pt.t), y: pToY(pt.p) });
  function fmtP(p) { return fmtPrice(p); }
  function label(x, y, text, col, align = 'left') {
    ctx.font = '11px ' + getComputedStyle(document.body).fontFamily;
    const w = ctx.measureText(text).width + 8;
    const lx = align === 'right' ? x - w : x;
    ctx.fillStyle = col; ctx.globalAlpha = 0.9; ctx.fillRect(lx, y - 8, w, 16); ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff'; ctx.fillText(text, lx + 4, y + 4);
  }
  function drawShape(d, preview = false) {
    const pts = d.pts.map(toXY);
    if (pts.some((p) => p.x === null || p.y === null)) return;
    const { w } = pane();
    ctx.strokeStyle = d.color; ctx.fillStyle = d.color; ctx.lineWidth = selected === d ? 2.5 : 1.6;
    ctx.setLineDash([]);
    const [a, b] = pts;
    switch (d.type) {
      case 'hline':
        ctx.beginPath(); ctx.moveTo(0, a.y); ctx.lineTo(w, a.y); ctx.stroke();
        label(w - 4, a.y, fmtP(d.pts[0].p), d.color, 'right'); break;
      case 'hray':
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(w, a.y); ctx.stroke();
        label(w - 4, a.y, fmtP(d.pts[0].p), d.color, 'right'); break;
      case 'trend': case 'ray': {
        let ex = b.x, ey = b.y;
        if (d.type === 'ray' && b.x !== a.x) { const k = (b.y - a.y) / (b.x - a.x); ex = b.x > a.x ? w : 0; ey = a.y + k * (ex - a.x); }
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ex, ey); ctx.stroke(); break;
      }
      case 'rect':
        ctx.globalAlpha = 0.15; ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); ctx.globalAlpha = 1;
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); break;
      case 'fib': {
        const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x) + 40;
        FIB_LEVELS.forEach((lv, i) => {
          const p = d.pts[1].p + (d.pts[0].p - d.pts[1].p) * lv;
          const y = pToY(p);
          if (y === null) return;
          if (i < FIB_LEVELS.length - 1) {
            const y2 = pToY(d.pts[1].p + (d.pts[0].p - d.pts[1].p) * FIB_LEVELS[i + 1]);
            ctx.globalAlpha = 0.07; ctx.fillStyle = FIB_COLORS[i]; ctx.fillRect(x1, y, x2 - x1, y2 - y); ctx.globalAlpha = 1;
          }
          ctx.strokeStyle = FIB_COLORS[i]; ctx.lineWidth = selected === d ? 2 : 1;
          ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
          ctx.font = '11px sans-serif'; ctx.fillStyle = FIB_COLORS[i];
          ctx.fillText(`${lv} (${fmtP(p)})`, x1 + 3, y - 3);
        });
        ctx.strokeStyle = d.color; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
        break;
      }
      case 'long': case 'short': {
        // pts[0] = wejście, pts[1] = cel (x = koniec), pts[2] = stop
        const c = pts[2] || { x: b.x, y: a.y + (a.y - b.y) / 2 };
        const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x);
        ctx.globalAlpha = 0.2; ctx.fillStyle = '#22c55e'; ctx.fillRect(x1, a.y, x2 - x1, b.y - a.y);
        ctx.fillStyle = '#f43f5e'; ctx.fillRect(x1, a.y, x2 - x1, c.y - a.y); ctx.globalAlpha = 1;
        ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x1, a.y); ctx.lineTo(x2, a.y); ctx.stroke();
        const e = d.pts[0].p, tp = d.pts[1].p, sl = d.pts[2] ? d.pts[2].p : e - (tp - e) / 2;
        const rr = Math.abs(sl - e) ? Math.abs(tp - e) / Math.abs(sl - e) : 0;
        label(x1 + 2, b.y + (b.y < a.y ? 10 : -10), `TP ${fmtP(tp)} (${fmtPct(((tp - e) / e) * 100 * (d.type === 'long' ? 1 : -1), 2)})`, '#16a34a');
        label(x1 + 2, c.y + (c.y > a.y ? -10 : 10), `SL ${fmtP(sl)}  R:R ${fmtNum(rr)}`, '#e11d48');
        if (selected === d) { ctx.fillStyle = '#fff'; ctx.fillRect(x2 - 4, c.y - 4, 8, 8); }
        break;
      }
      case 'text': {
        ctx.font = '600 13px ' + getComputedStyle(document.body).fontFamily;
        const tw = ctx.measureText(d.text || '').width;
        ctx.globalAlpha = 0.85; ctx.fillStyle = cssVar('--panel'); ctx.fillRect(a.x - 4, a.y - 15, tw + 8, 21); ctx.globalAlpha = 1;
        ctx.fillStyle = d.color; ctx.fillText(d.text || '', a.x, a.y);
        break;
      }
    }
    if ((selected === d || preview) && d.type !== 'text') {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = d.color; ctx.lineWidth = 1.5;
      for (const p of pts.slice(0, d.type === 'hline' ? 1 : 2)) { ctx.beginPath(); ctx.rect(p.x - 4, p.y - 4, 8, 8); ctx.fill(); ctx.stroke(); }
    }
  }
  function render() {
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ov.width, ov.height);
    if (!bars.length) return;
    const { w, h } = pane();
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    for (const d of o.drawings) drawShape(d);
    if (pending) drawShape(pending, true);
    ctx.restore();
  }
  function loop() {
    if (destroyed) return;
    if (!root.isConnected) { destroy(); return; }
    syncLevels();
    syncOrders();
    render();
    raf = requestAnimationFrame(loop);
  }

  // ---------- trafienia ----------
  function distSeg(px, py, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    let t = l ? ((px - a.x) * dx + (py - a.y) * dy) / l : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
  }
  function hit(x, y) {
    // uchwyty zaznaczonego
    if (selected) {
      const pts = selected.pts.map(toXY);
      for (let i = 0; i < pts.length; i++) if (Math.abs(pts[i].x - x) < 7 && Math.abs(pts[i].y - y) < 7) return { kind: 'handle', d: selected, i };
      if ((selected.type === 'long' || selected.type === 'short') && selected.pts[2]) {
        const c = toXY(selected.pts[2]); const x2 = Math.max(pts[0].x, pts[1].x);
        if (Math.abs(x2 - x) < 8 && Math.abs(c.y - y) < 8) return { kind: 'handle', d: selected, i: 2 };
      }
    }
    const { w } = pane();
    for (let k = o.drawings.length - 1; k >= 0; k--) {
      const d = o.drawings[k];
      const p = d.pts.map(toXY);
      if (p.some((q) => q.x === null || q.y === null)) continue;
      let ok = false;
      switch (d.type) {
        case 'hline': ok = Math.abs(p[0].y - y) < 6; break;
        case 'hray': ok = Math.abs(p[0].y - y) < 6 && x >= p[0].x - 6; break;
        case 'trend': ok = distSeg(x, y, p[0], p[1]) < 6; break;
        case 'ray': { const k2 = p[1].x !== p[0].x ? (p[1].y - p[0].y) / (p[1].x - p[0].x) : 0; const ex = p[1].x > p[0].x ? w : 0; ok = distSeg(x, y, p[0], { x: ex, y: p[0].y + k2 * (ex - p[0].x) }) < 6; break; }
        case 'rect': case 'fib': case 'long': case 'short': {
          const ys = [p[0].y, p[1].y, ...(p[2] ? [p[2].y] : [])];
          const x1 = Math.min(p[0].x, p[1].x) - 4, x2 = Math.max(p[0].x, p[1].x) + (d.type === 'fib' ? 40 : 4);
          ok = x >= x1 && x <= x2 && y >= Math.min(...ys) - 4 && y <= Math.max(...ys) + 4; break;
        }
        case 'text': ok = x >= p[0].x - 4 && x <= p[0].x + 10 + (d.text || '').length * 7.5 && y >= p[0].y - 16 && y <= p[0].y + 6; break;
      }
      if (ok) return { kind: 'body', d };
    }
    for (const [k, def] of Object.entries(LEVELS)) {
      if (!def.drag || !lines[k]) continue;
      const ly = pToY(lines[k].price);
      if (ly !== null && Math.abs(ly - y) < 6) return { kind: 'level', key: k, field: def.drag };
    }
    if (opts.onOrderMove) for (const [id, l] of Object.entries(orderLines)) {
      const ly = pToY(l.price);
      if (ly !== null && Math.abs(ly - y) < 6) return { kind: 'order', id, od: l.od };
    }
    return null;
  }

  // ---------- obsługa myszy / dotyku ----------
  const lock = (on) => chart.applyOptions({ handleScroll: !on, handleScale: !on });
  const local = (e) => { const r = host.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const ptAt = (x, y) => ({ t: xToTime(x), p: yToP(y) });
  const saveDrawings = debounce(() => opts.onDrawings(o.drawings.map(({ id, type, pts, color, text }) => ({ id, type, pts, color, text }))), 400);
  function setTool(t) {
    tool = t; pending = null;
    root.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    host.style.cursor = t === 'cursor' ? '' : 'crosshair';
    host.classList.toggle('drawing', t !== 'cursor');
    const hints = { cursor: 'Przeciągnij linię SL / TP / Inwalidacji, żeby ją przesunąć. Kliknij rysunek, żeby go zaznaczyć (Delete usuwa).', hline: 'Kliknij na wykresie, żeby postawić poziom.', hray: 'Kliknij świecę, od której ma iść promień.', text: 'Kliknij miejsce na tekst.', long: 'Kliknij wejście, potem cel (TP). Stop przeciągniesz uchwytem.', short: 'Kliknij wejście, potem cel (TP). Stop przeciągniesz uchwytem.' };
    $r('[data-hint]').textContent = hints[t] || 'Kliknij punkt początkowy i końcowy (albo przeciągnij).';
  }
  function finishPending() {
    if (!pending) return;
    if (pending.type === 'long' || pending.type === 'short') {
      const e = pending.pts[0].p, tp = pending.pts[1].p;
      pending.pts[2] = { t: pending.pts[1].t, p: e - (tp - e) / 2 };
    }
    o.drawings.push(pending);
    selected = pending; pending = null;
    saveDrawings();
    setTool('cursor');
  }
  function onDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const { x, y } = local(e);
    const { w, h } = pane();
    if (x > w || y > h || !bars.length) return;
    activeChart = self;
    if (tool !== 'cursor') {
      e.preventDefault(); e.stopPropagation(); lock(true);
      const pt = ptAt(x, y);
      if (pt.t === null || pt.p === null) return;
      if (tool === 'hline' || tool === 'hray') { pending = { id: uid(), type: tool, pts: [pt], color }; finishPending(); lock(false); return; }
      if (tool === 'text') {
        lock(false);
        const txt = prompt('Tekst na wykresie:');
        if (txt) { pending = { id: uid(), type: 'text', pts: [pt], color, text: txt }; finishPending(); }
        return;
      }
      if (pending) { pending.pts[1] = pt; finishPending(); lock(false); return; }
      pending = { id: uid(), type: tool, pts: [pt, { ...pt }], color };
      drag = { kind: 'create', sx: x, sy: y };
      return;
    }
    const hh = hit(x, y);
    if (!hh) { if (selected) { selected = null; } return; }
    e.preventDefault(); e.stopPropagation(); lock(true);
    if (hh.kind === 'level') { drag = { kind: 'level', field: hh.field, key: hh.key, price: null }; return; }
    if (hh.kind === 'order') { drag = { kind: 'order', id: hh.id, od: hh.od, price: null }; return; }
    selected = hh.d;
    drag = { kind: hh.kind, i: hh.i, start: ptAt(x, y), orig: hh.d.pts.map((p) => ({ ...p })), sx: x, sy: y, moved: false };
  }
  function onMove(e) {
    const { x, y } = local(e);
    if (!drag) {
      if (pending) { const pt = ptAt(x, y); if (pt.t !== null && pt.p !== null) pending.pts[1] = pt; return; }
      if (tool === 'cursor') {
        const hh = x < pane().w && y < pane().h ? hit(x, y) : null;
        host.style.cursor = !hh ? '' : hh.kind === 'level' || hh.kind === 'order' ? 'ns-resize' : hh.kind === 'handle' ? 'grab' : 'move';
      }
      return;
    }
    const pt = ptAt(x, y);
    if (pt.p === null) return;
    if (drag.kind === 'create') { if (pt.t !== null) pending.pts[1] = pt; return; }
    if (drag.kind === 'level' || drag.kind === 'order') { drag.price = +pt.p.toPrecision(8); return; }
    drag.moved = true;
    const d = selected;
    if (drag.kind === 'handle') { d.pts[drag.i] = drag.i === 2 ? { ...d.pts[2], p: pt.p } : (pt.t !== null ? pt : { ...d.pts[drag.i], p: pt.p }); return; }
    const dp = pt.p - drag.start.p, dt = pt.t !== null && drag.start.t !== null ? pt.t - drag.start.t : 0;
    d.pts = drag.orig.map((q) => ({ t: q.t + dt, p: q.p + dp }));
  }
  function onUp(e) {
    if (!drag) return;
    const { x, y } = local(e);
    if (drag.kind === 'create') {
      if (Math.hypot(x - drag.sx, y - drag.sy) > 6) finishPending();
      // inaczej: czekamy na drugie kliknięcie
    } else if (drag.kind === 'level') {
      if (drag.price) opts.onLevel(drag.field, drag.price, false);
    } else if (drag.kind === 'order') {
      if (drag.price) opts.onOrderMove(drag.od, drag.price);
    } else if (drag.moved) saveDrawings();
    drag = null;
    lock(false);
  }
  host.addEventListener('pointerdown', onDown, true);
  host.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  host.addEventListener('dblclick', (e) => {
    const { x, y } = local(e); const hh = hit(x, y);
    if (hh?.kind === 'body' && hh.d.type === 'text') { const t = prompt('Edytuj tekst:', hh.d.text); if (t !== null) { hh.d.text = t; saveDrawings(); } }
  });
  const onKey = (e) => {
    if (activeChart !== self || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { removeSelected(); e.preventDefault(); }
    if (e.key === 'Escape') { if (pending) pending = null; setTool('cursor'); selected = null; }
  };
  document.addEventListener('keydown', onKey);
  function removeSelected() {
    if (!selected) return;
    o.drawings = o.drawings.filter((d) => d !== selected);
    selected = null; saveDrawings();
  }

  // ---------- pasek narzędzi ----------
  root.querySelectorAll('[data-tool]').forEach((b) => b.onclick = () => setTool(tool === b.dataset.tool ? 'cursor' : b.dataset.tool));
  const drawColors = () => root.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === color));
  root.querySelectorAll('[data-color]').forEach((b) => b.onclick = () => {
    color = b.dataset.color; store.set('tcColor', color); drawColors();
    if (selected) { selected.color = color; saveDrawings(); }
  });
  drawColors();
  root.querySelector('[data-act="del"]').onclick = removeSelected;
  root.querySelector('[data-act="clear"]').onclick = () => { if (o.drawings.length && confirm('Usunąć wszystkie rysunki z tego wykresu?')) { o.drawings = []; selected = null; saveDrawings(); } };
  root.querySelector('[data-act="fit"]').onclick = () => { chart.timeScale().fitContent(); chart.priceScale('right').applyOptions({ autoScale: true }); };
  root.querySelector('[data-act="snap"]').onclick = () => {
    const shot = chart.takeScreenshot();
    const scale = shot.width / chartEl.clientWidth;
    const out = document.createElement('canvas');
    out.width = shot.width; out.height = shot.height + 40 * scale;
    const c = out.getContext('2d');
    c.fillStyle = cssVar('--panel') || '#141924'; c.fillRect(0, 0, out.width, out.height);
    c.drawImage(shot, 0, 40 * scale);
    c.drawImage(ov, 0, 40 * scale, chartEl.clientWidth * scale, chartEl.clientHeight * scale);
    c.font = `bold ${18 * scale}px sans-serif`; c.fillStyle = cssVar('--text');
    c.fillText(opts.title ? opts.title() : opts.symbol, 12 * scale, 27 * scale);
    out.toBlob((blob) => opts.onSnapshot(new File([blob], `${opts.symbol}_${iv}.png`, { type: 'image/png' })), 'image/png');
  };
  root.querySelector('[data-act="pine"]').onclick = async () => {
    const code = pineScript(opts.symbol, opts.levels(), o.drawings, opts.orders ? opts.orders() : []);
    try { await navigator.clipboard.writeText(code); toast('Skopiowano skrypt do TradingView', 'TradingView → Pine Editor → wklej (Ctrl+V) → „Dodaj do wykresu”. Otwórz wykres BYBIT:' + opts.symbol + '.P', 'ok', 9000); }
    catch { const w = window.open('', '_blank'); if (w) { w.document.body.innerText = code; } }
  };
  const ivBox = $r('[data-ivs]');
  const drawIvs = () => ivBox.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === iv));
  ivBox.onclick = (e) => { const k = e.target.dataset.k; if (k) { iv = k; store.set(ivKey, iv); drawIvs(); load(true); if (tvWidget) mountTv(); } };
  drawIvs();

  // ---------- świece ----------
  async function load(fit) {
    const m = ivMin(iv) * 60e3;
    let start, end;
    if (opts.mode === 'live') { end = Date.now(); start = end - 300 * m; }
    else {
      const pad = Math.max(dur * 1.2, 60 * m);
      end = Math.min(Date.now(), Math.ceil(o.closedAt + Math.max(dur * 0.8, 40 * m)));
      start = Math.max(Math.floor(opened - pad), end - 990 * m);
    }
    const info = $r('[data-info]');
    if (fit) info.textContent = 'Ładowanie świec…';
    try {
      const data = await api(`/api/kline?category=${opts.category || 'linear'}&symbol=${encodeURIComponent(opts.symbol)}&interval=${iv}&start=${Math.floor(start)}&end=${Math.floor(end)}`);
      if (destroyed) return;
      if (!data.length) throw new Error('brak danych');
      if (typeof lastCloseCache !== 'undefined') lastCloseCache[opts.symbol] = data[data.length - 1].close;
      bars = data.map((k) => ({ ...k, time: k.time - new Date(k.time * 1000).getTimezoneOffset() * 60 }));
      candles.setData(bars);
      if (opts.mode !== 'live') {
        const snap = (ms) => { const s = localSec(ms); let best = bars[0].time; for (const k of bars) if (k.time <= s) best = k.time; return best; };
        const isLong = o.side === 'Long';
        const mk = [];
        if (o.openedAt) mk.push({ time: snap(o.openedAt), position: isLong ? 'belowBar' : 'aboveBar', color: '#3b82f6', shape: isLong ? 'arrowUp' : 'arrowDown', text: isLong ? 'BUY' : 'SELL' });
        const fills = o.fills?.length ? o.fills : [{ time: o.closedAt, pnl: o.pnl }];
        for (const f of fills) mk.push({ time: snap(f.time), position: isLong ? 'aboveBar' : 'belowBar', color: f.pnl >= 0 ? cssVar('--green') : cssVar('--red'), shape: isLong ? 'arrowDown' : 'arrowUp', text: 'EXIT' });
        mk.sort((a, b) => a.time - b.time);
        candles.setMarkers(mk);
      }
      if (opts.mode === 'live' && opts.executions) {
        try {
          const ex = await opts.executions(localToMs(bars[0].time));
          const snap = (ms) => { const s2 = localSec(ms); let best = bars[0].time; for (const k of bars) if (k.time <= s2) best = k.time; return best; };
          const mk = ex.map((e) => ({ time: snap(e.time), position: e.side === 'Buy' ? 'belowBar' : 'aboveBar', color: e.side === 'Buy' ? '#22c55e' : '#f43f5e', shape: e.side === 'Buy' ? 'arrowUp' : 'arrowDown', text: `${e.side === 'Buy' ? 'B' : 'S'} ${fmtQty(e.qty)}` }));
          const merged = [];
          for (const m2 of mk.sort((a2, b2) => a2.time - b2.time)) { const last = merged[merged.length - 1]; if (last && last.time === m2.time && last.shape === m2.shape) continue; merged.push(m2); }
          candles.setMarkers(merged);
        } catch {}
      }
      if (fit) {
        if (opts.mode === 'live') ts().setVisibleLogicalRange({ from: bars.length - 120, to: bars.length + 15 });
        else ts().fitContent();
      }
      info.textContent = '';
    } catch (e) {
      info.textContent = 'Nie udało się pobrać świec: ' + e.message;
    }
  }

  // ---------- TradingView ----------
  let tvWidget = null;
  function mountTv() {
    const box = $r('[data-tv]');
    const id = 'tv_' + uid();
    box.innerHTML = `<div id="${id}" style="height:100%"></div>`;
    if (!tvScriptP) tvScriptP = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://s3.tradingview.com/tv.js'; s.onload = res; s.onerror = () => { tvScriptP = null; rej(new Error('Nie udało się wczytać TradingView')); }; document.head.appendChild(s); });
    tvScriptP.then(() => {
      if (destroyed) return;
      const sym = opts.category === 'spot' ? `BYBIT:${opts.symbol}` : `BYBIT:${opts.symbol}.P`;
      tvWidget = new TradingView.widget({
        container_id: id, autosize: true, symbol: sym, interval: iv, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Etc/UTC',
        theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark', style: '1', locale: 'pl',
        enable_publishing: false, allow_symbol_change: true, hide_side_toolbar: false, save_image: true, withdateranges: true, details: false, calendar: false,
      });
    }).catch((e) => { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
  }
  function setTab(t) {
    tab = t; store.set('tcTab', t);
    root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    $r('[data-own]').classList.toggle('hidden', t !== 'own');
    $r('[data-tools]').classList.toggle('hidden', t !== 'own');
    $r('[data-tvwrap]').classList.toggle('hidden', t !== 'tv');
    $r('[data-ivs]').classList.toggle('hidden', t !== 'own');
    if (t === 'tv') {
      if (!tvWidget) mountTv();
      $r('[data-hint]').innerHTML = 'To publiczny widżet TradingView – TradingView nie pozwala zalogować się w nim na Twoje konto, więc nie widać tu Twoich zapisanych rysunków. Twoje analizy otworzysz przyciskiem <b>TradingView ↗</b> (Twój wykres, ten sam symbol i interwał – najlepiej obok w drugim oknie). Snapshot 📷 z TradingView → „Kopiuj link” → wklej w Zdjęcia.';
    } else setTool(tool);
  }
  root.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => setTab(b.dataset.tab));
  $r('[data-tvopen]').onclick = () => {
    const tvSym = opts.category === 'spot' ? `BYBIT:${opts.symbol}` : `BYBIT:${opts.symbol}.P`;
    window.open(`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSym)}&interval=${encodeURIComponent(iv)}`, 'tradingview');
  };

  const self = { destroy, reload: () => load(false) };
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelAnimationFrame(raf); clearInterval(refreshT);
    ro.disconnect();
    window.removeEventListener('pointerup', onUp);
    document.removeEventListener('keydown', onKey);
    try { chart.remove(); } catch {}
  }
  setTab(tab);
  setTool('cursor');
  load(true);
  if (opts.mode === 'live') refreshT = setInterval(() => load(false), 20000);
  raf = requestAnimationFrame(loop);
  return self;
}
let activeChart = null;
const uid = () => Math.random().toString(36).slice(2, 10);

// ---------- eksport do TradingView (Pine Script v5) ----------
function pineScript(symbol, lv, drawings, orders) {
  const n = (v) => Number(v).toString();
  const col = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#f7a600');
  const q = (t) => String(t || '').replace(/["\\]/g, ' ').slice(0, 60);
  const out = [
    '//@version=5',
    `indicator("Dziennik: ${symbol} – poziomy", overlay=true, max_lines_count=200, max_boxes_count=50, max_labels_count=50)`,
    `// Wygenerowano ${new Date().toLocaleString('pl-PL')} – wklej w Pine Editor i kliknij "Dodaj do wykresu".`,
    '// Najlepiej na wykresie BYBIT:' + symbol + '.P. Po zmianie poziomów wygeneruj skrypt ponownie.',
  ];
  const hl = (price, title, color, style = 'hline.style_solid', w = 2) => price && out.push(`hline(${n(price)}, "${title} ${n(price)}", color=${color}, linestyle=${style}, linewidth=${w})`);
  hl(lv.entry, 'Entry', '#3b82f6', 'hline.style_solid', 1);
  hl(lv.sl || lv.slAuto, 'SL', '#f43f5e');
  hl(lv.tp || lv.tpAuto, 'TP', '#22c55e');
  hl(lv.inv, 'Inwalidacja', '#f97316', 'hline.style_dashed');
  hl(lv.liq, 'Likwidacja', '#e11d48', 'hline.style_dotted', 1);
  for (const od of orders || []) hl(od.trigger || od.price, `${od.trigger ? 'Stop' : 'Limit'} ${od.side}`, od.side === 'Buy' ? '#38bdf8' : '#c084fc', 'hline.style_dotted', 1);
  let i = 0;
  const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];
  for (const d of drawings || []) {
    i++;
    const [a, b] = d.pts || [];
    const c = col(d.color);
    if (!a) continue;
    switch (d.type) {
      case 'hline': hl(a.p, 'Poziom', c, 'hline.style_solid', 1); break;
      case 'hray': out.push(`var r${i} = line.new(${Math.round(a.t)}, ${n(a.p)}, ${Math.round(a.t) + 60000}, ${n(a.p)}, xloc=xloc.bar_time, extend=extend.right, color=${c}, width=1)`); break;
      case 'trend': case 'ray': out.push(`var t${i} = line.new(${Math.round(a.t)}, ${n(a.p)}, ${Math.round(b.t)}, ${n(b.p)}, xloc=xloc.bar_time, extend=${d.type === 'ray' ? 'extend.right' : 'extend.none'}, color=${c}, width=2)`); break;
      case 'rect': out.push(`var b${i} = box.new(${Math.round(Math.min(a.t, b.t))}, ${n(Math.max(a.p, b.p))}, ${Math.round(Math.max(a.t, b.t))}, ${n(Math.min(a.p, b.p))}, xloc=xloc.bar_time, border_color=${c}, bgcolor=color.new(${c}, 85))`); break;
      case 'fib':
        FIB.forEach((lvl, k) => {
          const p = b.p + (a.p - b.p) * lvl;
          out.push(`var f${i}_${k} = line.new(${Math.round(Math.min(a.t, b.t))}, ${n(+p.toPrecision(10))}, ${Math.round(Math.max(a.t, b.t))}, ${n(+p.toPrecision(10))}, xloc=xloc.bar_time, extend=extend.right, color=color.new(${c}, ${lvl === 0 || lvl === 1 ? 0 : 40}), width=1)`);
          out.push(`var fl${i}_${k} = label.new(${Math.round(Math.min(a.t, b.t))}, ${n(+p.toPrecision(10))}, "${lvl}", xloc=xloc.bar_time, style=label.style_none, textcolor=${c}, size=size.small)`);
        });
        break;
      case 'long': case 'short': {
        const st = d.pts[2] || { p: a.p - (b.p - a.p) / 2 };
        const t1 = Math.round(Math.min(a.t, b.t)), t2 = Math.round(Math.max(a.t, b.t));
        out.push(`var pt${i} = box.new(${t1}, ${n(Math.max(a.p, b.p))}, ${t2}, ${n(Math.min(a.p, b.p))}, xloc=xloc.bar_time, border_color=#22c55e, bgcolor=color.new(#22c55e, 80))`);
        out.push(`var ps${i} = box.new(${t1}, ${n(Math.max(a.p, st.p))}, ${t2}, ${n(Math.min(a.p, st.p))}, xloc=xloc.bar_time, border_color=#f43f5e, bgcolor=color.new(#f43f5e, 80))`);
        break;
      }
      case 'text': out.push(`var l${i} = label.new(${Math.round(a.t)}, ${n(a.p)}, "${q(d.text)}", xloc=xloc.bar_time, style=label.style_label_left, color=color.new(#000000, 100), textcolor=${c})`); break;
    }
  }
  return out.join('\n') + '\n';
}
