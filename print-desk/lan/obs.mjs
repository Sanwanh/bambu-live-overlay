import { readFile } from 'node:fs/promises';
import { machineStates, printers } from '../dist/domain.mjs';

const names = { p1s: 'P1S', x1c: 'X1 Carbon', h2s: 'H2S', p2s: 'P2S' };
const alarmModule = new URL('../dist/camera-alerts.mjs', import.meta.url);
const playerModule = new URL('../dist/camera-player.mjs', import.meta.url);
const viewerScript = `
import { cameraFault, createCameraAlarm } from '/obs/alerts.mjs';
import { playCamera } from '/obs/camera-player.mjs';

const statusLabels = ${JSON.stringify({
  ...machineStates, idle: '待機', failed: '列印異常', unknown: '狀態未知', unavailable: '狀態暫無法取得'
})};
const alarm = document.body.dataset.hostAlarmEnabled === 'true' ? null : createCameraAlarm();
const overview = document.querySelector('main').classList.contains('all');
const cards = new Map(Array.from(document.querySelectorAll('[data-printer]'), (card) => [card.dataset.printer, {
  feed: card.querySelector('.feed'),
  status: card.querySelector('.print-status'),
  state: card.querySelector('.state'),
  percent: card.querySelector('.print-percent'),
  remaining: card.querySelector('.print-remaining'),
  progress: card.querySelector('.print-progress'),
  fault: card.querySelector('.fault'),
  filaments: card.querySelector('.filament-data')
}]));
let machines = [];
let active = !document.hidden;

async function enableAlarm() {
  try { await alarm.enable(); } catch { /* OBS normally allows source audio to start automatically. */ }
}

function setActive(value) {
  active = value;
  if (!alarm) return;
  if (active) {
    alarm.update(machines);
    void enableAlarm();
  } else {
    alarm.disable();
  }
}

window.addEventListener('obsSourceActiveChanged', (event) => setActive(event.detail.active));
window.addEventListener('pagehide', () => setActive(false));
setActive(active);

function showFilaments(target, filaments) {
  const trays = new Map();
  const activeSlot = typeof filaments?.activeSlot === 'string' ? filaments.activeSlot : null;
  for (const tray of Array.isArray(filaments?.trays) ? filaments.trays : []) {
    if (typeof tray?.slot === 'string' && tray.slot && !trays.has(tray.slot)) trays.set(tray.slot, tray);
  }
  if (activeSlot && !trays.has(activeSlot)) trays.set(activeSlot, { slot: activeSlot, empty: false });
  if (!trays.size) {
    target.textContent = '尚未回報耗材';
    return;
  }

  const ordered = [...trays.values()].sort((a, b) => Number(b.slot === activeSlot) - Number(a.slot === activeSlot) ||
    Number(Boolean(a.empty)) - Number(Boolean(b.empty)));
  const shown = overview ? ordered.slice(0, 4) : ordered;
  const list = document.createElement('ul');
  list.className = 'filament-list';
  for (const tray of shown) {
    const tile = document.createElement('li');
    tile.className = 'filament-tray';
    const current = tray.slot === activeSlot;
    tile.classList.toggle('is-current', current);
    const slot = document.createElement('span');
    slot.className = 'tray-slot';
    const name = tray.kind === 'ams' && !tray.slot.startsWith('AMS ') ? 'AMS ' + tray.slot : tray.slot;
    slot.textContent = name + (current ? ' · 使用中' : '');
    const material = document.createElement('span');
    material.className = 'tray-material';
    if (!tray.empty && typeof tray.color === 'string' && /^#[0-9a-f]{6}$/i.test(tray.color)) {
      const swatch = document.createElement('span');
      swatch.className = 'tray-swatch';
      swatch.style.backgroundColor = tray.color;
      swatch.title = tray.color;
      material.append(swatch);
    }
    const label = document.createElement('span');
    label.textContent = tray.empty ? '空槽' : tray.material || '材質未回報';
    material.append(label);
    tile.append(slot, material);
    list.append(tile);
  }
  target.replaceChildren(list);
  if (ordered.length > shown.length) {
    const extra = document.createElement('span');
    extra.className = 'tray-overflow';
    extra.textContent = '+' + (ordered.length - shown.length) + ' 槽';
    target.append(extra);
  }
}

function remainingText(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return [hours ? hours + ' 小時' : '', minutes ? minutes + ' 分' : ''].filter(Boolean).join(' ');
}

function showPrintStatus(card, state, progress, remainingMinutes) {
  const displayState = Object.hasOwn(statusLabels, state) ? state : 'unknown';
  const inProgress = ['running', 'paused'].includes(displayState);
  const percent = inProgress && Number.isFinite(progress) && progress >= 0 && progress <= 100
    ? Math.round(progress) : null;
  const eta = inProgress && Number.isSafeInteger(remainingMinutes) && remainingMinutes > 0 ? remainingText(remainingMinutes) : '';
  card.status.dataset.state = displayState;
  card.state.textContent = statusLabels[displayState];
  card.percent.hidden = percent === null;
  card.progress.hidden = percent === null;
  card.percent.textContent = percent === null ? '' : percent + '%';
  card.remaining.hidden = !eta;
  card.remaining.textContent = eta ? '剩餘 ' + eta : '';
  if (percent === null) card.progress.removeAttribute('value');
  else card.progress.value = percent;
}

async function refreshStatus() {
  try {
    const response = await fetch('/obs/status', { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw Error('Status unavailable');
    const current = await response.json();
    if (!Array.isArray(current)) throw Error('Invalid status');
    machines = current;
    for (const [id, card] of cards) {
      const machine = machines.find((item) => item.id === id);
      const fault = machine ? cameraFault(machine) : null;
      showPrintStatus(card, fault ? 'failed' : machine?.state, machine?.progress, machine?.remainingMinutes);
      card.fault.textContent = fault || '';
      card.fault.hidden = !fault;
      card.feed.classList.toggle('has-fault', Boolean(fault));
      showFilaments(card.filaments, machine?.filaments);
    }
    if (active) alarm?.update(machines);
  } catch {
    for (const card of cards.values()) showPrintStatus(card, 'unavailable');
  } finally {
    setTimeout(refreshStatus, 4000);
  }
}

void refreshStatus();

const players = Array.from(document.querySelectorAll('img[data-src]'), (image) => playCamera(image, image.nextElementSibling));
window.addEventListener('pagehide', () => { for (const stop of players) stop(); });
`;

function layout(view, cameraAvailable, hostAlarmEnabled) {
  const all = view === 'all';
  const cards = printers.filter(({ id }) => all || id === view).map(({ id }) => {
    const label = names[id];
    const image = cameraAvailable(id) ?
      '<img hidden data-src="/obs/cameras/' + id + '/snapshot?inline=1" alt="' + label + ' 即時畫面">' +
      '<p class="camera-message"><strong>相機連線中</strong><span></span></p>' :
      '<p>相機尚未設定</p>';
    return '<section data-printer="' + id + '"><header><h2>' + label +
      '</h2></header><div class="feed">' + image +
      '<div class="print-status" data-state="unknown"><div class="print-status-line"><strong class="state">' +
      '讀取狀態中</strong><span class="print-percent" hidden></span><span class="print-remaining" hidden></span></div>' +
      '<progress class="print-progress" max="100" aria-label="列印進度" hidden></progress></div>' +
      '<div class="fault" hidden></div></div><footer class="filament"><span>耗材</span>' +
      '<div class="filament-data">讀取中</div></footer></section>';
  }).join('');
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>列印工作台｜${all ? '四機總覽' : names[view]}</title>
  <style>
    *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%}
    body{display:grid;grid-template-rows:auto 1fr;gap:16px;padding:20px;background:#111615;color:#edf3ef;font:24px system-ui,sans-serif}
    h1,h2,p{margin:0}h1{font-size:1.3em}h2{font-size:1em;font-weight:600}
    main{display:grid;gap:16px;min-height:0}
    main.all{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr))}
    section{display:grid;grid-template-rows:auto minmax(0,1fr) auto;padding:14px;gap:10px;background:#222a26;border:1px solid #39453d;border-radius:12px;min-height:0;min-width:0}
    .feed{position:relative;display:grid;place-items:center;background:#0c100e;border-radius:8px;overflow:hidden}
    .print-status{--state-color:#ecf1ed;position:absolute;z-index:1;top:10px;left:10px;max-width:calc(100% - 20px);padding:7px 12px;background:#101613f5;border:1px solid #ffffff45;border-radius:7px;color:var(--state-color);font-size:clamp(18px,2vw,28px);line-height:1.22;pointer-events:none}
    .print-status[data-state=running]{--state-color:#a8f0be}
    .print-status[data-state=paused],.print-status[data-state=clear]{--state-color:#ffd68c}
    .print-status[data-state=failed]{--state-color:#ffa3a8}
    .print-status[data-state=offline],.print-status[data-state=unknown],.print-status[data-state=unavailable],.print-status[data-state=unconfigured]{--state-color:#c3ccd0}
    .print-status-line{display:flex;flex-wrap:wrap;align-items:baseline;gap:.2em .65em}
    .print-percent{color:#fff;font-weight:700;font-variant-numeric:tabular-nums}
    .print-remaining{color:#e7ede9;font-size:.82em;font-weight:600;font-variant-numeric:tabular-nums}
    .print-progress{display:block;appearance:none;width:100%;height:4px;margin-top:6px;border:0;border-radius:4px;background:#fff3;color:var(--state-color);overflow:hidden}
    .print-progress[hidden]{display:none}
    .print-progress::-webkit-progress-bar{background:transparent}
    .print-progress::-webkit-progress-value{background:var(--state-color)}
    .print-progress::-moz-progress-bar{background:var(--state-color)}
    p{color:#b8c6bc;padding:12px;text-align:center}
    .camera-message span{display:block;margin-top:6px;font-size:.72em}
    img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
    .filament{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:12px;color:#c1d4c8;font-size:.82em}
    .filament>span{padding:7px 0;font-weight:600;white-space:nowrap}
    .filament-data{display:flex;align-items:center;min-height:36px;min-width:0;gap:9px}
    .filament-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:7px;list-style:none;padding:0;margin:0;flex:1;min-width:0}
    .all .filament-list{grid-template-columns:repeat(4,minmax(0,1fr))}
    .filament-tray{display:grid;gap:2px;padding:4px 8px;background:#18201c;border:1px solid #3b4b42;border-radius:6px;min-width:0}
    .filament-tray.is-current{border-color:#9bccae;background:#25392d}
    .tray-slot{color:#bccec2;font-size:.75em}
    .tray-material{display:flex;align-items:center;gap:5px;color:#f1f6f2;font-weight:600;min-width:0}
    .tray-slot,.tray-material>span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tray-swatch{flex:none;width:.75em;height:.75em;border:1px solid #ffffff75;border-radius:50%}
    .tray-overflow{flex:none;white-space:nowrap;font-size:.82em}
    .fault{position:absolute;z-index:1;left:12px;right:12px;bottom:12px;padding:8px 12px;background:#4a171c;color:#ffe5e5;border-radius:6px;text-align:center;overflow-wrap:anywhere}
    .feed.has-fault::after{content:'';position:absolute;z-index:2;inset:0;border:5px solid #ff535c;border-radius:inherit;animation:camera-fault 1s ease-in-out infinite;pointer-events:none}
    @keyframes camera-fault{50%{opacity:.45}}
    @media(prefers-reduced-motion:reduce){.feed.has-fault::after{animation:none}}
  </style><body data-host-alarm-enabled="${hostAlarmEnabled === true}"><header><h1>列印工作台｜${all ? '四機總覽' : names[view]}</h1></header>
  <main class="${all ? 'all' : ''}">${cards}</main><script type="module" src="/obs/viewer.mjs"></script></body></html>`;
}

export function createObsHandler({ port, cameraAvailable, serve, statuses, hostAlarmEnabled = false }) {
  return async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + port || req.headers['sec-fetch-site'] === 'cross-site') {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' blob:; style-src 'unsafe-inline'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    if (path === '/obs/viewer.mjs') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end(viewerScript);
    }
    if (path === '/obs/alerts.mjs' || path === '/obs/camera-player.mjs') {
      const module = await readFile(path === '/obs/alerts.mjs' ? alarmModule : playerModule);
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end(module);
    }
    if (path === '/obs/status') {
      const current = await statuses();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(current));
    }
    const camera = /^\/obs\/cameras\/(p1s|x1c|h2s|p2s)(?:\/(snapshot))?$/.exec(path);
    if (camera) return serve(req, res, camera[1], camera[2] || 'stream');
    const page = /^\/obs\/(all|p1s|x1c|h2s|p2s)$/.exec(path);
    if (page) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(layout(page[1], cameraAvailable, hostAlarmEnabled));
    }
    res.writeHead(404);
    res.end();
  };
}
