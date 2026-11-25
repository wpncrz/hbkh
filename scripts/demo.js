// Uruchamia aplikację na osobnych danych demo (folder data-demo/), żeby obejrzeć UI bez klucza API.
const path = require('path');
process.env.DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data-demo');
const db = require('../server/db');

if (!db.state.trades.length) {
  const syms = { BTCUSDT: 95000, ETHUSDT: 3400, SOLUSDT: 180, XRPUSDT: 2.2, DOGEUSDT: 0.32, LINKUSDT: 19 };
  const setups = db.state.settings.setups;
  const notes = [
    'Czyste wybicie z konsolidacji na 15m, wolumen potwierdził. Trzymałem do pierwszego oporu.',
    'Retest poziomu po wybiciu, wejście na reakcji. SL pod knotem.',
    'Za wcześnie wszedłem – nie poczekałem na zamknięcie świecy. Do poprawy.',
    'Sweep płynności pod dołkiem z Azji i powrót do range. Książkowy setup.',
    'FOMO po dużej zielonej świecy. Bez planu, wyszedłem na minusie.',
    '',
  ];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const now = Date.now();
  for (let i = 0; i < 140; i++) {
    const sym = Object.keys(syms)[Math.floor(rnd() * 6)];
    const base = syms[sym] * (0.85 + rnd() * 0.3);
    const side = rnd() > 0.45 ? 'Long' : 'Short';
    const win = rnd() < 0.52;
    const move = base * (0.003 + rnd() * 0.025) * (win ? 1 : -0.7);
    const entry = +base.toPrecision(6);
    const exit = +(side === 'Long' ? entry + move : entry - move).toPrecision(6);
    const notional = 500 + rnd() * 4500;
    const qty = +(notional / entry).toPrecision(4);
    const fees = notional * 0.00055 * 2;
    const pnl = +((side === 'Long' ? exit - entry : entry - exit) * qty - fees).toFixed(4);
    const closedAt = now - Math.floor(rnd() * 90 * 864e5);
    const openedAt = closedAt - Math.floor((5 + rnd() * 600) * 60000);
    const sl = +(side === 'Long' ? entry - base * 0.012 : entry + base * 0.012).toPrecision(6);
    const n = notes[Math.floor(rnd() * notes.length)];
    db.state.trades.push({
      id: db.uid('t_'), source: rnd() > 0.1 ? 'bybit' : 'manual', category: 'linear', symbol: sym, side, status: 'closed',
      fills: [{ orderId: db.uid(), qty, entryPrice: entry, exitPrice: exit, pnl, time: closedAt, openFee: fees / 2, closeFee: fees / 2, leverage: 10 }],
      qty, entryPrice: entry, exitPrice: exit, entryValue: entry * qty, pnl, fees: +fees.toFixed(4), funding: 0, leverage: 10,
      openedAt, closedAt, notes: n, setup: rnd() > 0.3 ? setups[Math.floor(rnd() * setups.length)] : '',
      tags: rnd() > 0.6 ? ['A+'] : [], mistakes: !win && rnd() > 0.5 ? [db.state.settings.mistakes[Math.floor(rnd() * 4)]] : [],
      emotions: rnd() > 0.5 ? [db.state.settings.emotions[Math.floor(rnd() * 4)]] : [], rating: Math.ceil(rnd() * 5),
      stopLoss: rnd() > 0.3 ? sl : null, takeProfit: null, risk: null, screenshots: [], timeframe: '15m', followedPlan: win ? 'yes' : 'partial',
      createdAt: now, updatedAt: now,
    });
  }
  db.state.settings.startBalance = 5000;
  db.flush();
  console.log('Wygenerowano 140 trejdów demo w', process.env.DATA_DIR);
}
require('../server/index.js');
