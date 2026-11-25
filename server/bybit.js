// Klient Bybit API v5 (REST) + adresy WebSocket.
const crypto = require('crypto');

const NETWORKS = {
  mainnet: { rest: 'https://api.bybit.com', wsPrivate: 'wss://stream.bybit.com/v5/private', wsPublic: 'wss://stream.bybit.com/v5/public' },
  bytick: { rest: 'https://api.bytick.com', wsPrivate: 'wss://stream.bytick.com/v5/private', wsPublic: 'wss://stream.bytick.com/v5/public' },
  testnet: { rest: 'https://api-testnet.bybit.com', wsPrivate: 'wss://stream-testnet.bybit.com/v5/private', wsPublic: 'wss://stream-testnet.bybit.com/v5/public' },
  demo: { rest: 'https://api-demo.bybit.com', wsPrivate: 'wss://stream-demo.bybit.com/v5/private', wsPublic: 'wss://stream.bybit.com/v5/public' },
};

function endpoints(settings) {
  const n = NETWORKS[settings.network] || NETWORKS.mainnet;
  if (settings.network === 'custom' && settings.customRestUrl) {
    return { ...NETWORKS.mainnet, rest: settings.customRestUrl.replace(/\/$/, '') };
  }
  return n;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class BybitClient {
  constructor(settings) {
    this.key = settings.apiKey;
    this.secret = settings.apiSecret;
    this.ep = endpoints(settings);
    this.recvWindow = 10000;
    this.timeOffset = 0;
  }

  get hasKeys() {
    return Boolean(this.key && this.secret);
  }

  sign(payload) {
    return crypto.createHmac('sha256', this.secret).update(payload).digest('hex');
  }

  async syncTime() {
    try {
      const r = await this.get('/v5/market/time', {}, false);
      const server = Number(r.timeNano ? BigInt(r.timeNano) / 1000000n : r.timeSecond * 1000);
      this.timeOffset = server - Date.now();
    } catch {}
  }

  async get(path, params = {}, auth = true, attempt = 0) {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    const qs = new URLSearchParams(clean).toString();
    const url = `${this.ep.rest}${path}${qs ? '?' + qs : ''}`;
    const headers = { 'Content-Type': 'application/json' };
    if (auth) {
      if (!this.hasKeys) throw new Error('Brak kluczy API Bybit – uzupełnij je w Ustawieniach.');
      const ts = String(Date.now() + this.timeOffset);
      headers['X-BAPI-API-KEY'] = this.key;
      headers['X-BAPI-TIMESTAMP'] = ts;
      headers['X-BAPI-RECV-WINDOW'] = String(this.recvWindow);
      headers['X-BAPI-SIGN'] = this.sign(ts + this.key + this.recvWindow + qs);
    }
    let res;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    } catch (e) {
      if (attempt < 3) { await sleep(1000 * (attempt + 1)); return this.get(path, params, auth, attempt + 1); }
      throw new Error(`Brak połączenia z Bybit (${this.ep.rest}): ${e.message}`);
    }
    if (res.status === 403) throw new Error('Bybit zwrócił 403 – dostęp zablokowany (region/IP). Spróbuj sieci "bytick" w ustawieniach.');
    if (res.status === 429 && attempt < 5) { await sleep(1500 * (attempt + 1)); return this.get(path, params, auth, attempt + 1); }
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { throw new Error(`Nieprawidłowa odpowiedź Bybit (HTTP ${res.status}): ${text.slice(0, 200)}`); }
    if (json.retCode === 10002 && attempt < 2) { await this.syncTime(); return this.get(path, params, auth, attempt + 1); }
    if ((json.retCode === 10006 || json.retCode === 10018) && attempt < 5) { await sleep(2000 * (attempt + 1)); return this.get(path, params, auth, attempt + 1); }
    if (json.retCode !== 0) {
      const hints = { 10003: 'Nieprawidłowy klucz API', 10004: 'Błędny podpis – sprawdź API Secret', 10005: 'Klucz nie ma uprawnień (potrzebne: Read-Only, Contract/Unified)', 10010: 'IP nie jest na białej liście klucza API' };
      throw new Error(`Bybit ${json.retCode}: ${hints[json.retCode] || json.retMsg}`);
    }
    return json.result;
  }

  // Pobiera wszystkie strony (cursor) w danym zakresie czasu.
  async paged(path, params) {
    const out = [];
    let cursor;
    let guard = 0;
    do {
      const r = await this.get(path, { ...params, cursor });
      out.push(...(r.list || []));
      cursor = r.nextPageCursor;
      guard++;
      await sleep(60);
    } while (cursor && guard < 200);
    return out;
  }

  // Bybit ogranicza zakres zapytań historycznych do 7 dni – iterujemy oknami.
  async windowed(path, params, startMs, endMs, onProgress) {
    const WEEK = 7 * 24 * 3600 * 1000 - 1000;
    const out = [];
    const total = Math.max(1, Math.ceil((endMs - startMs) / WEEK));
    let i = 0;
    for (let end = endMs; end > startMs; end -= WEEK) {
      const start = Math.max(startMs, end - WEEK);
      const list = await this.paged(path, { ...params, startTime: start, endTime: end, limit: 100 });
      out.push(...list);
      i++;
      onProgress && onProgress(i / total);
    }
    return out;
  }

  closedPnl(category, startMs, endMs, onProgress) {
    return this.windowed('/v5/position/closed-pnl', { category }, startMs, endMs, onProgress);
  }

  executions(category, startMs, endMs, onProgress) {
    return this.windowed('/v5/execution/list', { category }, startMs, endMs, onProgress);
  }

  async positions(category) {
    if (category === 'linear') {
      const [usdt, usdc] = await Promise.all([
        this.paged('/v5/position/list', { category, settleCoin: 'USDT', limit: 200 }),
        this.paged('/v5/position/list', { category, settleCoin: 'USDC', limit: 200 }).catch(() => []),
      ]);
      return [...usdt, ...usdc];
    }
    return this.paged('/v5/position/list', { category, limit: 200 });
  }

  async wallet() {
    try {
      const r = await this.get('/v5/account/wallet-balance', { accountType: 'UNIFIED' });
      return r.list?.[0];
    } catch (e) {
      const r = await this.get('/v5/account/wallet-balance', { accountType: 'CONTRACT' });
      return r.list?.[0];
    }
  }

  apiKeyInfo() {
    return this.get('/v5/user/query-api');
  }

  kline(category, symbol, interval, start, end) {
    return this.get('/v5/market/kline', { category, symbol, interval, start, end, limit: 1000 }, false);
  }

  wsAuthPayload() {
    const expires = Date.now() + this.timeOffset + 10000;
    return { op: 'auth', args: [this.key, expires, this.sign('GET/realtime' + expires)] };
  }
}

module.exports = { BybitClient, endpoints, NETWORKS };
