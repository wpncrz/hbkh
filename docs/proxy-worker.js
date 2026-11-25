// Cloudflare Worker: serwuje aplikację (folder docs/) + mały proxy do Bybit API.
// Bybit blokuje zapytania REST z przeglądarki (CORS) – ten proxy tylko przekazuje
// podpisane zapytania GET do Bybit i dokleja nagłówki CORS. Nie zapisuje niczego.
// Ten sam plik możesz też wkleić jako samodzielny Worker (bez folderu docs).

const ALLOWED_HOSTS = [
  'api.bybit.com', 'api.bytick.com', 'api-testnet.bybit.com', 'api-demo.bybit.com',
  'api.bybit.nl', 'api.bybit.eu', 'api.bybit.kz', 'api.bybitglobal.com', 'api.byhkbit.com',
];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'X-BAPI-API-KEY, X-BAPI-SIGN, X-BAPI-TIMESTAMP, X-BAPI-RECV-WINDOW, X-Target-Host, Content-Type',
  'Access-Control-Max-Age': '86400',
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function proxy(request, url) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET') return json({ error: 'Tylko GET' }, 405);
  const target = (request.headers.get('X-Target-Host') || 'api.bybit.com').toLowerCase();
  if (!ALLOWED_HOSTS.includes(target)) return json({ error: 'Niedozwolony host: ' + target }, 400);
  const path = url.pathname.slice('/bybit-proxy'.length) || '/';
  if (!path.startsWith('/v5/')) return json({ ok: true, proxy: 'bybit', hosts: ALLOWED_HOSTS });

  const headers = new Headers({ 'Content-Type': 'application/json', 'User-Agent': 'trading-journal-proxy/1.0' });
  for (const [k, v] of request.headers) if (/^x-bapi-/i.test(k)) headers.set(k, v);
  try {
    const r = await fetch(`https://${target}${path}${url.search}`, { method: 'GET', headers });
    return new Response(await r.text(), {
      status: r.status,
      headers: { ...CORS, 'Content-Type': r.headers.get('Content-Type') || 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    return json({ retCode: -1, retMsg: 'Proxy nie połączył się z Bybit: ' + e.message }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/bybit-proxy')) return proxy(request, url);
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Trading Journal – Bybit proxy działa ✓', { headers: CORS });
  },
};
