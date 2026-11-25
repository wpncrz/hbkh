// Prosty, trwały magazyn danych w plikach JSON (bez natywnych zależności).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const EXEC_FILE = path.join(DATA_DIR, 'executions.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const DEFAULT_SETTINGS = {
  apiKey: '',
  apiSecret: '',
  network: 'mainnet', // mainnet | bytick | testnet | demo | custom
  customRestUrl: '',
  categories: ['linear'],
  autoSyncMinutes: 5,
  liveTracking: true,
  mergePartials: true,
  historyDays: 730,
  startBalance: 0,
  currency: 'USDT',
  setups: ['Breakout', 'Retest', 'Range', 'Trend continuation', 'Reversal', 'Liquidity sweep', 'News'],
  mistakes: ['FOMO', 'Za duża pozycja', 'Brak SL', 'Przesunięty SL', 'Za wczesne wyjście', 'Revenge trade', 'Overtrading', 'Wejście bez planu'],
  emotions: ['Spokój', 'Pewność', 'Strach', 'Chciwość', 'Frustracja', 'Nuda', 'Euforia'],
  notifications: true,
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

const state = readJson(DB_FILE, {});
state.trades = state.trades || [];
state.drafts = state.drafts || {};
state.meta = state.meta || {};
state.settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };

let executions = readJson(EXEC_FILE, {});

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 150);
}
function flush() {
  clearTimeout(saveTimer);
  writeJsonAtomic(DB_FILE, state);
}
let execTimer = null;
function saveExecutions() {
  clearTimeout(execTimer);
  execTimer = setTimeout(() => writeJsonAtomic(EXEC_FILE, executions), 300);
}

process.on('exit', () => {
  try { writeJsonAtomic(DB_FILE, state); writeJsonAtomic(EXEC_FILE, executions); } catch {}
});

const uid = (p = '') => p + crypto.randomBytes(6).toString('hex');

module.exports = {
  DATA_DIR,
  UPLOADS_DIR,
  state,
  get executions() { return executions; },
  set executions(v) { executions = v; saveExecutions(); },
  save,
  flush,
  saveExecutions,
  uid,
  DEFAULT_SETTINGS,
};
