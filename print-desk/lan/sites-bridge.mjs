import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { get } from 'node:http';
import { isIP } from 'node:net';

const key = process.env.PRINT_DESK_BRIDGE_KEY;
const site = process.env.PRINT_DESK_SITE_URL;
const accessToken = process.env.PRINT_DESK_SITE_ACCESS_TOKEN;
const tunnelPattern = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/;
const sitePattern = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.chatgpt\.site$/;

export function siteClientIp(headers) {
  const ip = headers['x-print-desk-client-ip'];
  const time = headers['x-print-desk-client-time'];
  const proof = headers['x-print-desk-client-proof'];
  if (!key || typeof ip !== 'string' || !isIP(ip) || typeof time !== 'string' || !/^\d{13}$/.test(time) ||
      Math.abs(Date.now() - Number(time)) > 120_000 || typeof proof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof)) return;
  const expected = createHmac('sha256', key).update(time + '\n' + ip).digest('base64url');
  if (timingSafeEqual(Buffer.from(proof), Buffer.from(expected))) return ip;
}

function localTunnelReady(origin, port) {
  return new Promise((resolve, reject) => {
    get({ hostname: '127.0.0.1', port, path: '/mode.json', signal: AbortSignal.timeout(3_000),
      headers: { Host: new URL(origin).hostname, 'X-Forwarded-Proto': 'https' }
    }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    }).once('error', reject);
  });
}

export function startSiteBridge(tunnelUrlFile, tunnelPort) {
  if (!site && !key) return;
  if (!sitePattern.test(site || '') || !/^[A-Za-z0-9_-]{43}$/.test(key || '')) {
    console.warn('GPT Site 同步設定無效，請核對站台網址與同步金鑰。');
    return;
  }
  const endpoint = site + '/_printdesk/bridge';
  let lastResult;

  async function sync() {
    let result = 'GPT Site 連線同步完成。';
    let retry = 30_000;
    try {
      const origin = (await readFile(tunnelUrlFile, 'utf8')).trim();
      if (!tunnelPattern.test(origin)) throw Error('等待本機 HTTPS 通道');
      // The URL file is written after cloudflared connects. Check its local upstream without depending on an internet round trip.
      if (!await localTunnelReady(origin, tunnelPort)) throw Error('本機通道尚未連上工作台');
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      if (accessToken) headers['OAI-Sites-Authorization'] = 'Bearer ' + accessToken;
      const response = await fetch(endpoint, {
        method: 'POST', headers, body: JSON.stringify({ origin }), redirect: 'error', signal: AbortSignal.timeout(10000)
      });
      await response.body?.cancel();
      if (!response.ok) throw Error('GPT Site 回傳 HTTP ' + response.status);
    } catch (error) {
      retry = 8_000;
      const reason = /^(等待本機 HTTPS 通道|本機通道尚未連上工作台|GPT Site 回傳 HTTP \d+)$/.test(error.message) ?
        error.message : '連線未完成';
      result = 'GPT Site 同步等待重試（' + reason + '）。';
    } finally {
      if (result !== lastResult) console.log(result);
      lastResult = result;
      setTimeout(sync, retry).unref();
    }
  }

  void sync();
}
