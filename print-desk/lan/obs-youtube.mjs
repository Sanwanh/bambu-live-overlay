import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const defaultConfig = join(homedir(), 'Library/Application Support/obs-studio/plugin_config/obs-websocket/config.json');
const requests = ['GetStreamStatus', 'GetCurrentProgramScene', 'GetStreamServiceSettings'];
const hash = (value) => createHash('sha256').update(value).digest('base64');

async function readCurrentBroadcast(configFile) {
  const config = JSON.parse(await readFile(configFile, 'utf8'));
  const { server_port: port, server_password: password } = config;
  if (config.server_enabled !== true || config.auth_required !== true ||
      !Number.isInteger(port) || port < 1 || port > 65535 || typeof password !== 'string' || !password) return null;

  return new Promise((resolve) => {
    const socket = new WebSocket('ws://127.0.0.1:' + port);
    const timer = setTimeout(() => finish(null), 1800);
    const send = (op, d) => socket.send(JSON.stringify({ op, d }));
    function finish(source) {
      clearTimeout(timer);
      if (socket.readyState < WebSocket.CLOSING) socket.close();
      resolve(source);
    }
    socket.addEventListener('error', () => finish(null));
    socket.addEventListener('close', () => finish(null));
    socket.addEventListener('message', ({ data }) => {
      try {
        const { op, d } = JSON.parse(data);
        if (op === 0) {
          const { salt, challenge } = d.authentication || {};
          if (typeof salt !== 'string' || typeof challenge !== 'string') return finish(null);
          send(1, { rpcVersion: 1, eventSubscriptions: 0, authentication: hash(hash(password + salt) + challenge) });
        }
        if (op === 2) send(8, { requestId: 'print-desk-youtube', haltOnFailure: true, requests: requests.map((requestType) => ({ requestType })) });
        if (op === 9 && d.requestId === 'print-desk-youtube') {
          const [stream, scene, service] = d.results;
          if (d.results.length !== requests.length || d.results.some((item) => !item.requestStatus.result)) return finish(null);
          const settings = service.responseData?.streamServiceSettings;
          const id = settings?.broadcast_id;
          if (!stream.responseData?.outputActive || !scene.responseData?.currentProgramSceneName?.startsWith('Print Desk | ') ||
              !/^YouTube\b/i.test(settings?.service || '') || typeof id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(id)) return finish(null);
          finish({ url: 'https://www.youtube.com/watch?v=' + id, videoId: id });
        }
      } catch { finish(null); }
    });
  });
}

export function createObsYoutubeReader(configFile = defaultConfig) {
  let cache;
  return function currentYoutube() {
    const now = Date.now();
    if (!cache || now >= cache.expires) {
      cache = { expires: now + 5000, result: readCurrentBroadcast(configFile).catch(() => null) };
    }
    return cache.result;
  };
}
