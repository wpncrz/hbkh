/* Nakładka backtestu: małe okno „zawsze na wierzchu” (Document Picture-in-Picture) nad TradingView.
 * Zapisuje trejdy z backtestu do konta „Backtest” w dzienniku (te same dane, te same statystyki). */
'use strict';

let overlayWin = null;

async function ensureBacktestAccount() {
  let a = (S.settings.accounts || []).find((x) => x.kind === 'backtest');
  if (!a) {
    a = await api('/api/accounts', { method: 'POST', body: { name: 'Backtest', kind: 'backtest', network: 'mainnet', categories: ['linear'] } });
    await reloadSettings();
  }
  return a;
}

const OVERLAY_CSS = `
html, body { margin: 0; height: 100%; }
body { background: var(--bg); color: var(--text); font: 13px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif; overflow: hidden; }
.ov { display: flex; flex-direction: column; height: 100%; transition: opacity .5s var(--ease); }
.ov-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--line); background: var(--panel); }
.ov-head .logo { width: 20px; height: 20px; border-radius: 6px; background: linear-gradient(135deg, var(--sea), #5b8cff); flex: none; }
.ov-stats { font: 600 12px var(--mono); color: var(--sea); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ov-stats .dim { color: var(--dim); font-weight: 400; }
.ov-head .sp { flex: 1; }
.ib { width: 28px; height: 28px; border-radius: 8px; border: 1px solid var(--line2); background: var(--panel2); color: var(--muted); cursor: pointer; display: grid; place-items: center; padding: 0; font-size: 14px; }
.ib:hover { color: var(--text); border-color: var(--sea); }
.ib.on { color: var(--sea); border-color: var(--sea); background: var(--sea-bg); }
.ov-body { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 9px; transition: opacity .4s, filter .4s; }
.ov-row { display: flex; gap: 6px; align-items: center; }
.ov input[type=text], .ov input[type=number], .ov select, .ov textarea { background: var(--bg2); border: 1px solid var(--line2); border-radius: 8px; padding: 6px 8px; color: var(--text); font: inherit; outline: none; min-width: 0; }
.ov input:focus, .ov textarea:focus, .ov select:focus { border-color: var(--sea); }
.ov textarea { resize: none; width: 100%; box-sizing: border-box; }
.side { display: flex; border: 1px solid var(--line2); border-radius: 8px; overflow: hidden; flex: none; }
.side button { border: 0; background: var(--bg2); color: var(--muted); padding: 6px 10px; cursor: pointer; font-weight: 700; font-size: 12px; }
.side button.on.l { background: var(--green-bg); color: var(--green); }
.side button.on.s { background: var(--red-bg); color: var(--red); }
.rbtns { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
.rbtns button { border: 1px solid var(--line2); background: var(--bg2); color: var(--muted); border-radius: 7px; padding: 6px 0; cursor: pointer; font: 700 12px var(--mono); transition: all .15s; }
.rbtns button:hover { border-color: var(--sea); color: var(--text); }
.rbtns button.on { background: var(--sea-bg); border-color: var(--sea); color: var(--sea); }
.rbtns button.neg.on { background: var(--red-bg); border-color: var(--red); color: var(--red); }
.shot { position: relative; border: 1.5px dashed var(--line2); border-radius: 9px; min-height: 64px; display: grid; place-items: center; color: var(--dim); font-size: 12px; text-align: center; cursor: pointer; overflow: hidden; background: var(--bg2); }
.shot.has { border-style: solid; border-color: var(--sea); }
.shot img { width: 100%; max-height: 120px; object-fit: cover; display: block; }
.shot .x { position: absolute; top: 4px; right: 4px; background: rgba(0,0,0,.6); color: #fff; border: 0; border-radius: 6px; width: 22px; height: 22px; cursor: pointer; }
.save { border: 0; border-radius: 9px; padding: 9px; font-weight: 700; cursor: pointer; color: #04212a; background: linear-gradient(180deg, var(--sea), var(--sea-strong)); }
.save:disabled { opacity: .45; cursor: default; }
.last { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; }
.last div { display: flex; gap: 6px; color: var(--muted); padding: 3px 6px; border-radius: 6px; background: var(--panel); }
.last b { font-family: var(--mono); }
.pos { color: var(--green); } .neg { color: var(--red); } .muted { color: var(--muted); } .dimt { color: var(--dim); }
.hint { font-size: 11px; color: var(--dim); }
.flash { animation: fl .6s; } @keyframes fl { from { background: var(--sea-bg); } }
/* tryb bezczynności: przygaszone i zwinięte do paska */
.ov.idle { opacity: .42; }
.ov.idle .ov-body { opacity: 0; pointer-events: none; }
.ov.idle .ov-head { border-bottom-color: transparent; background: transparent; }
`;

async function openOverlay() {
  if (overlayWin && !overlayWin.closed) { overlayWin.focus(); return; }
  const acc = await ensureBacktestAccount();
  let win;
  const size = { width: 340, height: 470 };
  if ('documentPictureInPicture' in window) {
    try { win = await documentPictureInPicture.requestWindow(size); } catch (e) { win = null; }
  }
  if (!win) {
    win = window.open('', 'tj_overlay', `width=${size.width},height=${size.height},popup=yes`);
    if (!win) { toast('Nie udało się otworzyć nakładki', 'Przeglądarka zablokowała okno – zezwól na wyskakujące okna dla tej strony.', 'err', 8000); return; }
    toast('Nakładka otwarta jako zwykłe okno', 'Twoja przeglądarka nie obsługuje okna „zawsze na wierzchu” (Chrome 116+).', '', 7000);
    win.document.open(); win.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Backtest</title></head><body></body></html>'); win.document.close();
  }
  overlayWin = win;
  buildOverlay(win, acc);
  win.addEventListener('pagehide', () => { overlayWin = null; });
}

function buildOverlay(win, acc) {
  const d = win.document;
  d.title = 'Backtest';
  d.documentElement.dataset.theme = store.get('theme', 'dark');
  const link = d.createElement('link');
  link.rel = 'stylesheet'; link.href = new URL('style.css', location.href).href;
  d.head.appendChild(link);
  const st = d.createElement('style'); st.textContent = OVERLAY_CSS; d.head.appendChild(st);

  const prefs = store.get('btPrefs', { symbol: 'BTCUSDT', setup: '', side: 'Long' });
  const setups = [...new Set([...(S.settings.setups || []), ...S.allTrades.filter((t) => accId(t) === acc.id).map((t) => t.setup).filter(Boolean)])];
  const session = { start: Date.now(), list: [] };
  d.body.innerHTML = `<div class="ov" id="ov">
    <div class="ov-head">
      <div class="logo"></div>
      <div class="ov-stats" id="st"></div>
      <span class="sp"></span>
      <button class="ib" id="cap" title="Zrzut okna TradingView (pierwszy raz: wybierz okno do udostępnienia)">📸</button>
      <button class="ib" id="pin" title="Nie przygaszaj">📌</button>
      <button class="ib" id="jr" title="Pokaż trejdy z backtestu w dzienniku">↗</button>
    </div>
    <div class="ov-body">
      <div class="ov-row">
        <input type="text" id="sym" value="${esc(prefs.symbol)}" placeholder="Symbol" style="width:96px;text-transform:uppercase">
        <div class="side"><button data-s="Long" class="l">Long</button><button data-s="Short" class="s">Short</button></div>
        <select id="setup" style="flex:1"><option value="">setup…</option>${setups.map((x) => `<option ${x === prefs.setup ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      </div>
      <div class="rbtns" id="rb">${[-1, 0, 1, 2, 3].map((r) => `<button data-r="${r}" class="${r < 0 ? 'neg' : ''}">${r > 0 ? '+' : ''}${r}R</button>`).join('')}<input type="number" step="0.1" id="rc" placeholder="R" title="Dowolny wynik w R" style="padding:5px;text-align:center"></div>
      <div class="shot" id="shot">📷 Ctrl+V wklej screena<br><span class="hint">albo 📸 u góry · przeciągnij plik</span></div>
      <textarea id="note" rows="3" placeholder="Opis: dlaczego wejście, co zadziałało / co nie…"></textarea>
      <button class="save" id="save" disabled>Zapisz trejd  <span class="hint" style="color:inherit;opacity:.7">Ctrl+Enter</span></button>
      <div class="last" id="last"></div>
    </div>
  </div>`;
  const $o = (sel) => d.querySelector(sel);
  const ov = $o('#ov');
  let side = prefs.side, R = null, shotBlob = null, pinned = store.get('btPin', false), stream = null;

  // ---- statystyki sesji i całego backtestu
  const drawStats = () => {
    const all = S.allTrades.filter((t) => accId(t) === acc.id);
    const sR = session.list.reduce((s, t) => s + t.pnl, 0);
    const sw = session.list.filter((t) => t.pnl > 0).length;
    const aR = all.reduce((s, t) => s + (Number(t.pnl) || 0), 0);
    $o('#st').innerHTML = session.list.length
      ? `${session.list.length} · <span class="${sR >= 0 ? 'pos' : 'neg'}">${sR >= 0 ? '+' : ''}${fmtNum(sR, 1)}R</span> · WR ${Math.round((sw / session.list.length) * 100)}% <span class="dim">| razem ${all.length} · ${aR >= 0 ? '+' : ''}${fmtNum(aR, 1)}R</span>`
      : `Backtest <span class="dim">| ${all.length} trejdów · ${aR >= 0 ? '+' : ''}${fmtNum(aR, 1)}R</span>`;
    $o('#last').innerHTML = session.list.slice(-3).reverse().map((t) => `<div><b class="${t.pnl > 0 ? 'pos' : t.pnl < 0 ? 'neg' : 'muted'}">${t.pnl > 0 ? '+' : ''}${fmtNum(t.pnl, 1)}R</b> ${esc(t.symbol)} ${t.side}${t.setup ? ' · ' + esc(t.setup) : ''}${t.shot ? ' · 📷' : ''}</div>`).join('');
  };
  const canSave = () => { $o('#save').disabled = !(R !== null && $o('#sym').value.trim()); };
  const drawSide = () => d.querySelectorAll('.side button').forEach((b) => b.classList.toggle('on', b.dataset.s === side));
  const drawR = () => { d.querySelectorAll('#rb button').forEach((b) => b.classList.toggle('on', Number(b.dataset.r) === R && $o('#rc').value === '')); canSave(); };
  drawSide(); drawStats();
  d.querySelectorAll('.side button').forEach((b) => b.onclick = () => { side = b.dataset.s; drawSide(); });
  d.querySelectorAll('#rb button').forEach((b) => b.onclick = () => { $o('#rc').value = ''; R = Number(b.dataset.r); drawR(); });
  $o('#rc').oninput = (e) => { R = e.target.value === '' ? null : Number(e.target.value); drawR(); };
  $o('#sym').oninput = canSave;

  // ---- zrzut ekranu: wklejenie, upuszczenie, przechwycenie okna
  const setShot = (blob) => {
    shotBlob = blob;
    const box = $o('#shot');
    if (!blob) { box.classList.remove('has'); box.innerHTML = '📷 Ctrl+V wklej screena<br><span class="hint">albo 📸 u góry · przeciągnij plik</span>'; return; }
    box.classList.add('has');
    box.innerHTML = `<img src="${URL.createObjectURL(blob)}"><button class="x" title="Usuń">✕</button>`;
    box.querySelector('.x').onclick = (e) => { e.stopPropagation(); setShot(null); };
  };
  d.addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    if (f) { e.preventDefault(); setShot(f); }
  });
  const shotBox = $o('#shot');
  shotBox.ondragover = (e) => e.preventDefault();
  shotBox.ondrop = (e) => { e.preventDefault(); const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/')); if (f) setShot(f); };
  shotBox.onclick = () => { if (!shotBlob) { const i = d.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.onchange = () => i.files[0] && setShot(i.files[0]); i.click(); } };
  $o('#cap').onclick = async () => {
    try {
      if (!stream || !stream.active) {
        stream = await win.navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'window' }, audio: false });
        $o('#cap').classList.add('on');
        stream.getVideoTracks()[0].addEventListener('ended', () => { stream = null; $o('#cap').classList.remove('on'); });
      }
      const video = d.createElement('video');
      video.srcObject = stream; video.muted = true;
      await video.play();
      await new Promise((r) => setTimeout(r, 120));
      const c = d.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      video.pause(); video.srcObject = null;
      c.toBlob((b) => b && setShot(b), 'image/png');
    } catch (e) { $o('#shot').innerHTML = `<span class="hint">Zrzut niedostępny: ${esc(e.message)}<br>Użyj Ctrl+V (w TradingView: zrzut → Kopiuj obraz)</span>`; }
  };

  // ---- zapis
  const save = async () => {
    if ($o('#save').disabled) return;
    const sym = normSym($o('#sym').value) || $o('#sym').value.trim().toUpperCase();
    const body = {
      accountId: acc.id, symbol: sym, side, setup: $o('#setup').value, pnl: R, resultR: R, risk: 1, backtest: true,
      closedAt: Date.now(), notes: $o('#note').value.trim(), tags: ['backtest'], category: 'linear',
    };
    $o('#save').disabled = true;
    try {
      const t = await api('/api/trades', { method: 'POST', body });
      if (shotBlob) {
        const fd = new FormData();
        fd.append('files', shotBlob, `${sym}_backtest.png`);
        fd.append('kind', 'backtest');
        t.screenshots = await api(`/api/trade/${t.id}/screenshots`, { method: 'POST', body: fd });
      }
      S.allTrades.push(t); applyAccount(); updateTopbar();
      session.list.push({ ...t, shot: !!shotBlob });
      store.set('btPrefs', { symbol: sym, setup: body.setup, side });
      $o('#note').value = ''; $o('#rc').value = ''; R = null; setShot(null); drawR(); drawStats();
      $o('#st').classList.remove('flash'); void $o('#st').offsetWidth; $o('#st').classList.add('flash');
      if (currentView !== 'settings' && S.account === acc.id) rerender();
    } catch (e) { $o('#st').textContent = 'Błąd zapisu: ' + e.message; canSave(); }
  };
  $o('#save').onclick = save;
  d.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save(); }
    if (d.activeElement?.tagName === 'INPUT' || d.activeElement?.tagName === 'TEXTAREA') return;
    if (e.key === 'l' || e.key === 'L') { side = 'Long'; drawSide(); }
    if (e.key === 's' || e.key === 'S') { side = 'Short'; drawSide(); }
    const map = { '1': 1, '2': 2, '3': 3, '0': 0, '-': -1 };
    if (e.key in map) { $o('#rc').value = ''; R = map[e.key]; drawR(); }
  });
  $o('#jr').onclick = () => { switchAccount(acc.id); store.set('journalMode', 'list'); location.hash = '#/journal'; window.focus(); };

  // ---- przygaszanie, gdy nie używasz
  let idleT = null;
  const busy = () => d.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(d.activeElement.tagName) && (d.activeElement.value || '').length > 0 && d.activeElement.id === 'note';
  const goIdle = () => { if (!pinned && !busy()) ov.classList.add('idle'); };
  const wake = () => { clearTimeout(idleT); ov.classList.remove('idle'); };
  d.addEventListener('mouseenter', wake);
  d.addEventListener('mousemove', wake);
  d.addEventListener('mouseleave', () => { clearTimeout(idleT); idleT = setTimeout(goIdle, 2500); });
  d.addEventListener('focusin', wake);
  const drawPin = () => $o('#pin').classList.toggle('on', pinned);
  $o('#pin').onclick = () => { pinned = !pinned; store.set('btPin', pinned); drawPin(); if (pinned) wake(); };
  drawPin();
  idleT = setTimeout(goIdle, 4000);
  win.addEventListener('pagehide', () => { if (stream) stream.getTracks().forEach((t) => t.stop()); });
  setTimeout(() => $o('#sym').focus(), 50);
}
