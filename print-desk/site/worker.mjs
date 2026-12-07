const leaseDuration = 240_000;
const bridgePath = '/_printdesk/bridge';
const maxLeaseBody = 512;
const encoder = new TextEncoder();
const secretPattern = /^[A-Za-z0-9_-]{32,128}$/;
const quickOrigin = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/;
const apiPath = /^\/api(?:\/[a-z0-9._-]+)+$/i;
const staticPath = /^\/(?:[a-z0-9-]+\.(?:css|mjs)|assets\/[a-z0-9-]+\.webp|vendor\/[a-z0-9-]+\.mjs)$/;
const rateLimited = new Set(['/api/login', '/api/register', '/api/account/password']);
const responseHeaderNames = [
  'content-type', 'content-disposition', 'content-security-policy', 'referrer-policy',
  'strict-transport-security', 'x-content-type-options', 'x-accel-buffering',
];

function json(status, data, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function unavailable() {
  return json(503, { error: '列印工作台暫時無法從外網連線，請稍後再試。' });
}

function isQuickOrigin(value) {
  return typeof value === 'string' && quickOrigin.test(value) && new URL(value).origin === value;
}

function hmacKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function bridgeAuthorized(request, secret) {
  const bearer = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(request.headers.get('authorization') || '')?.[1];
  if (!bearer) return false;
  const message = encoder.encode('print-desk-origin-registration');
  const proof = await crypto.subtle.sign('HMAC', await hmacKey(bearer), message);
  return crypto.subtle.verify('HMAC', await hmacKey(secret), proof, message);
}

async function smallJson(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(maxLeaseBody);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.length;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function registerOrigin(request, env) {
  if (request.method !== 'POST') return json(405, { error: '不支援這個操作。' }, { Allow: 'POST' });
  if (!await bridgeAuthorized(request, env.PRINT_DESK_BRIDGE_KEY)) return json(401, { error: '通道認證失敗。' });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    return json(415, { error: '請以 JSON 註冊通道。' });
  }
  const input = await smallJson(request);
  if (!isQuickOrigin(input?.origin)) {
    return json(400, { error: '通道必須使用有效的 Quick Tunnel HTTPS 網址。' });
  }
  const expiresMs = Date.now() + leaseDuration;
  await env.DB.prepare('INSERT INTO print_desk_bridge(id,origin,expires_ms) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET origin=excluded.origin,expires_ms=excluded.expires_ms')
    .bind(input.origin, expiresMs).run();
  return json(200, { ok: true, expiresMs });
}

async function addClientProof(headers, request, secret) {
  const ip = request.headers.get('cf-connecting-ip') || '';
  if (!/^[a-f0-9:.]{3,45}$/i.test(ip)) return;
  const time = String(Date.now());
  const data = encoder.encode(time + '\n' + ip);
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), data));
  const proof = btoa(String.fromCharCode(...signed)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  headers.set('X-Print-Desk-Client-IP', ip);
  headers.set('X-Print-Desk-Client-Time', time);
  headers.set('X-Print-Desk-Client-Proof', proof);
}

function copyAppCookie(response, headers) {
  const cookies = response.headers.getSetCookie?.() ?? response.headers.getAll?.('Set-Cookie') ?? [];
  for (const cookie of cookies) {
    const app = /^pd_session=([a-f0-9]{64})?(?:;|$)/.exec(cookie);
    if (!app) continue;
    const age = /(?:^|;\s*)max-age=([0-9]{1,9})(?:;|$)/i.exec(cookie)?.[1];
    if (age === undefined || (!app[1] && age !== '0')) continue;
    headers.set('Set-Cookie', `pd_session=${app[1] || ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}; Secure`);
    return;
  }
}

async function proxy(request, url, env) {
  const api = apiPath.test(url.pathname);
  if (!api && url.pathname !== '/' && url.pathname !== '/mode.json' && !staticPath.test(url.pathname)) {
    return json(404, { error: '找不到頁面。' });
  }
  const post = request.method === 'POST';
  if (request.method !== 'GET' && !(api && post)) {
    return json(405, { error: '不支援這個操作。' }, { Allow: api ? 'GET, POST' : 'GET' });
  }
  if (post && (request.headers.get('origin') !== url.origin || request.headers.get('sec-fetch-site') === 'cross-site')) {
    return json(403, { error: '請從工作台送出操作。' });
  }
  const current = await env.DB.prepare('SELECT origin FROM print_desk_bridge WHERE id=1 AND expires_ms>?').bind(Date.now()).first();
  if (!isQuickOrigin(current?.origin)) return unavailable();
  const target = new URL(current.origin);
  target.pathname = url.pathname;
  target.search = url.search;

  const headers = new Headers();
  for (const name of ['accept', 'content-type']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (api) {
    const cookie = /(?:^|;\s*)pd_session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.get('cookie') || '')?.[1];
    if (cookie) headers.set('Cookie', 'pd_session=' + cookie);
  }
  if (post) {
    headers.set('Origin', target.origin);
    if (rateLimited.has(url.pathname)) await addClientProof(headers, request, env.PRINT_DESK_BRIDGE_KEY);
  }

  const response = await fetch(target, {
    method: request.method, headers, body: post ? request.body : undefined,
    redirect: 'manual', cache: 'no-store', signal: request.signal,
  });
  const contentType = response.headers.get('content-type') || '';
  if ((response.status >= 300 && response.status < 400) ||
      (response.status >= 400 && !/^application\/json(?:;|$)/i.test(contentType))) {
    await response.body?.cancel();
    return unavailable();
  }
  const output = new Headers({ 'Cache-Control': 'no-store' });
  for (const name of responseHeaderNames) {
    const value = response.headers.get(name);
    if (value) output.set(name, value);
  }
  if (api) copyAppCookie(response, output);
  return new Response(response.body, { status: response.status, headers: output });
}

export default {
  async fetch(request, env) {
    if (!env.DB || typeof env.PRINT_DESK_BRIDGE_KEY !== 'string' || !secretPattern.test(env.PRINT_DESK_BRIDGE_KEY)) return unavailable();
    const url = new URL(request.url);
    try {
      return await (url.pathname === bridgePath ? registerOrigin(request, env) : proxy(request, url, env));
    } catch {
      return unavailable();
    }
  }
};
