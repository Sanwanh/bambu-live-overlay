import { printers } from '../dist/domain.mjs';

const raw = process.env.BAMBUDDY_URL?.trim();
const url = raw ? new URL(raw) : null;
if (url && (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)) {
  throw Error('BAMBUDDY_URL 必須是 Bambuddy 的 HTTP(S) 網址');
}
const key = process.env.BAMBUDDY_KEY;
const cameraToken = process.env.BAMBUDDY_CAMERA_TOKEN?.trim();
const apiBase = url?.href.replace(/\/$/, '') + '/api/v1';
const mapping = Object.fromEntries(printers.map(({ id }) => {
  const raw = process.env['BAMBUDDY_' + id.toUpperCase() + '_ID'];
  const value = Number(raw);
  if (raw && (!Number.isSafeInteger(value) || value < 1)) throw Error(id + ' 的 Bambuddy 機台 ID 無效');
  return [id, value || null];
}));
const ids = Object.values(mapping).filter(Boolean);
if (new Set(ids).size !== ids.length) throw Error('Bambuddy 機台 ID 不可重複');
const configured = Boolean(url && key);
export const integration = configured && ids.length > 0;
export const printerId = (id) => mapping[id] || null;

export class BackendError extends Error {
  constructor(message, upstreamStatus = 0) {
    super(message);
    this.upstreamStatus = upstreamStatus;
  }
}
async function request(path, input, method = input === undefined ? 'GET' : 'POST') {
  if (!configured) throw new BackendError('請先在 .env 設定 BAMBUDDY_URL 與 BAMBUDDY_KEY');
  const headers = { 'X-API-Key': key, Accept: 'application/json' };
  let body = input;
  if (input !== undefined && !(input instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(input);
  }
  let response;
  try {
    response = await fetch(apiBase + path, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(input instanceof FormData ? 45000 : 8000) });
  } catch {
    throw new BackendError('Bambuddy 連線逾時或無法連線');
  }
  if (!response.ok) throw new BackendError('Bambuddy 回傳 HTTP ' + response.status + '。請核對 API 金鑰權限、機台及檔案設定。', response.status);
  if (response.status === 204) return {};
  try { return await response.json(); } catch { throw new BackendError('無法讀取 Bambuddy 回應'); }
}
export const detail = (id) => request('/printers/' + id);
export const status = (id) => request('/printers/' + id + '/status');
export async function listPrinters() {
  const items = await request('/printers');
  if (!Array.isArray(items)) throw new BackendError('無法讀取 Bambuddy 機台清單');
  return items.filter((item) => Number.isSafeInteger(item?.id) && item.id > 0);
}
const supportedModels = {
  p1s: ['p1s', 'c12'], x1c: ['x1c', 'x1carbon', '3dprinterx1carbon', 'blp001'],
  h2s: ['h2s', 'o1s'], p2s: ['p2s', 'n7']
};
export function modelMatches(model, type) {
  const normalized = String(model || '').toLowerCase().replace(/bambulab|[^a-z0-9]/g, '');
  return supportedModels[type]?.includes(normalized) || false;
}
export async function machines() {
  return Promise.all(printers.map(async (item) => {
    const id = printerId(item.id);
    if (!integration || !id) return { ...item, state: 'unconfigured' };
    try {
      const report = await status(id);
      const current = String(report.state || '').toUpperCase();
      const machineState = ['RUNNING', 'PREPARE', 'SLICING'].includes(current) ? 'running' : current === 'PAUSE' ? 'paused' :
        !report.connected ? 'offline' : report.awaiting_plate_clear ? 'clear' : current === 'FAILED' ? 'failed' :
        ['IDLE', 'FINISH'].includes(current) ? 'idle' : 'offline';
      const connectedState = !report.connected && !report.awaiting_plate_clear ? 'offline' : machineState;
      const active = ['running', 'paused'].includes(connectedState);
      const remainingMinutes = active && Number.isSafeInteger(report.remaining_time) && report.remaining_time >= 0 ? report.remaining_time : null;
      return { ...item, state: connectedState, progress: active ? report.progress : null, remainingMinutes,
        job: active ? report.current_print || report.subtask_name || null : null,
        nozzle: report.temperatures?.nozzle, bed: report.temperatures?.bed };
    } catch { return { ...item, state: 'offline' }; }
  }));
}
export async function command(id, action) {
  if (action === 'clear') return request('/printers/' + id + '/clear-plate', {});
  return request('/printers/' + id + '/control', { command: action });
}
export async function uploadSliced(bytes, filename) {
  const data = new FormData();
  data.append('file', new Blob([bytes], { type: 'application/octet-stream' }), filename);
  const result = await request('/library/files', data);
  if (!Number.isSafeInteger(result?.id) || result.id < 1) throw new BackendError('沒有收到 Bambuddy 檔案 ID');
  return result;
}
export const addQueue = (input) => request('/queue/', input);
export const queue = () => request('/queue/');
export const history = () => request('/queue/history?limit=200');

let cameraTokenPromise;
let cachedCameraToken;
async function streamToken() {
  if (cameraToken) return cameraToken;
  if (cachedCameraToken?.expiry > Date.now()) return cachedCameraToken.value;
  cameraTokenPromise ||= request('/printers/camera/stream-token', {}).then((result) => {
    if (typeof result?.token !== 'string' || !result.token) throw new BackendError('Bambuddy 未提供相機權限憑證');
    cachedCameraToken = { value: result.token, expiry: Date.now() + 50 * 60000 };
    return result.token;
  }).finally(() => { cameraTokenPromise = undefined; });
  return cameraTokenPromise;
}

export async function openCamera(id, mode, viewer, signal) {
  const params = new URLSearchParams({ token: await streamToken() });
  if (mode === 'stream') {
    params.set('fps', '6');
    params.set('viewer', viewer);
  }
  const timer = AbortSignal.timeout(12000);
  const headersController = new AbortController();
  const onTimeout = () => headersController.abort();
  timer.addEventListener('abort', onTimeout, { once: true });
  try {
    const response = await fetch(apiBase + '/printers/' + id + '/camera/' + mode + '?' + params, {
      redirect: 'error', signal: AbortSignal.any([signal, headersController.signal])
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) cachedCameraToken = null;
      throw new BackendError('相機無法提供畫面（HTTP ' + response.status + '）', response.status);
    }
    return response;
  } catch (error) {
    if (error instanceof BackendError) throw error;
    throw new BackendError('機台相機連線中斷或逾時');
  } finally {
    timer.removeEventListener('abort', onTimeout);
  }
}

export function stopCamera(id, viewer) {
  return request('/printers/' + id + '/camera/stop?viewer=' + encodeURIComponent(viewer), {});
}
