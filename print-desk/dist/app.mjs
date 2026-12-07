import { printers, materials, colors, statuses, machineStates, dateLabel, taipeiInput, accountStatuses } from './domain.mjs';
import { icon } from './icons.mjs';
import { cameraFault, createCameraAlarm } from './camera-alerts.mjs';
import { playCamera } from './camera-player.mjs';

const root = document.querySelector('#app');
const modal = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const base = new URL('.', location.href);
let state;
let section = 'overview';
let entryMode = 'login';
let loginName = '';
let loginNotice = '';
let accountFilter = 'all';
let accountQuery = '';
let stopPreview;
let filter = 'all';
let query = '';
let toastTimer;
let selectedCamera = 'all';
let liveSource = 'camera';
let cameraPlaying = true;
let cameraPlayers = [];
const cameraAlarm = createCameraAlarm();
const cameraKey = (id, type) => './api/cameras/' + id + '/' + type;
const pages = {
  overview: ['總覽', 'dashboard'], jobs: ['列印申請', 'file'], preview: ['模型預覽', 'box'], schedule: ['機台排程', 'calendar'],
  machines: ['機台管理', 'printer'], live: ['直播監看', 'camera'], accounts: ['帳號權限', 'badge'], notices: ['通知中心', 'bell']
};
const scheduled = ['scheduled', 'sending', 'verify', 'queued'];
const active = ['running', 'paused'];
const filters = { all: '全部', pending: '待審核', approved: '已核准', scheduled: '已排程', running: '列印中', done: '已完成', issues: '退回／異常' };
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const admin = () => state.user?.role === 'admin';
const canSubmitJob = () => Boolean(state.user && (admin() || state.user.canSubmit !== false));
const submissionPaused = '管理員已暫停你的送件權限。你可以查看既有申請。';
const submissionStatus = (allowed) => allowed ? '允許上傳' : '暫停上傳';
const accountRoles = { admin: '管理員', user: '一般成員' };
const profileFor = (id) => state.profiles?.find((profile) => profile.id === id);
const accountFor = (username) => state.accounts?.find((entry) => entry.username === username);
const feedLabel = (profile) => profile?.ams ? '支援 AMS' : '外掛料盤 · 單色';
const liveState = () => state.live || { youtube: null, allowMembers: false, available: [] };
const liveConfiguration = () => {
  const { youtube, allowMembers, available } = liveState();
  return JSON.stringify([youtube, allowMembers, available]);
};
const canControlMachines = () => state.controlAvailable ?? state.integration;
const machineName = (p) => p.id === 'x1c' ? 'X1 Carbon' : p.model;
const hits = (group, status) => group === 'all' || group === status ||
  (group === 'scheduled' && scheduled.includes(status)) || (group === 'running' && active.includes(status)) ||
  (group === 'issues' && ['rejected', 'failed', 'verify'].includes(status));
const styleCounter = (name, data) => '<span class="tag ' + escape(name) + '">' + escape(data[name] || name) + '</span>';
const fileMark = () => '<span class="file-glyph">' + icon('box', 18) + '</span>';
const brand = () => '<div class="brand"><span class="brand-icon">' + icon('print-nozzle', 28) + '</span><div><strong>列印工作台</strong><small>PRINT DESK</small></div></div>';
const btn = (label, action, extra = '', ic = '', id = '') => '<button type="button" class="btn ' + extra + '" data-action="' + action + '" data-id="' + escape(id) + '">' + (ic ? icon(ic, 17) : '') + escape(label) + '</button>';
const quiet = (label, action, id = '') => '<button type="button" class="quiet" data-action="' + action + '" data-id="' + escape(id) + '">' + escape(label) + '</button>';
const model = (id) => printers.find((p) => p.id === id)?.model || '—';
const swatch = (color) => '<span class="swatch" style="--color:' + (colors.find(([name]) => name === color)?.[1] || '#e8dcf9') + '"></span>';
const panel = (title, body, action = '') => '<section class="section"><div class="section-head"><h2>' + title + '</h2>' + action + '</div>' + body + '</section>';
const field = (label, name, type, value = '', attrs = '') => '<label>' + label + '<input name="' + name + '" type="' + type + '" value="' + escape(value) + '" ' + attrs + '></label>';
const option = (value, label, selected) => '<option value="' + escape(value) + '"' + (value === selected ? ' selected' : '') + '>' + escape(label) + '</option>';
const stamp = () => new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());
function inform(message) {
  toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.textContent = ''; }, 3500);
}
async function api(path, input, signal) {
  const headers = { Accept: 'application/json' };
  let body;
  if (input instanceof FormData) body = input;
  else if (input !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(input);
  }
  const response = await fetch(new URL('api' + path, base), { method: input === undefined ? 'GET' : 'POST', headers, body, signal, cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '作業失敗');
  return result;
}
async function refresh() { state = await api('/state'); render(); }
function go(page, chosen = 'all') {
  if (section === 'preview') clearModelPreview();
  section = page;
  filter = chosen;
  query = '';
  render();
  window.scrollTo(0, 0);
}
function renderEntry() {
  const register = !state.user && entryMode === 'register';
  const forced = Boolean(state.user?.passwordChange);
  const email = register ? field('電子郵件', 'email', 'email', '', 'required maxlength="160" autocomplete="email"') : '';
  const username = field('帳號', 'username', 'text', register ? '' : loginName,
    'required autocomplete="username" maxlength="32"' + (register ? ' minlength="3" pattern="[a-zA-Z0-9._\\-]{3,32}" aria-describedby="username-hint"' : ''));
  const password = forced || register ? newPasswordFields(forced) :
    field('密碼', 'password', 'password', '', 'required maxlength="128" autocomplete="current-password"');
  const mode = forced ? 'password' : register ? 'register' : 'login';
  const title = forced ? '更改臨時密碼' : register ? '申請工作台帳號' : '登入列印工作台';
  const desc = forced ? '請先更改管理員提供的臨時密碼，才可進入工作台。' :
    register ? '管理員會查看你的申請資料。核准後即可用自己的帳號登入。' :
    '使用已核准的帳號登入，查看申請和列印進度。';
  const controls = forced ? btn('登出', 'logout', '', 'exit') :
    btn(register ? '返回登入' : '申請新帳號', 'entry', '', register ? '' : 'badge', register ? 'login' : 'register');
  entryShell(
    '<h1>' + title + '</h1><p class="hint entry-description">' + desc + '</p>' +
    (loginNotice && !register && !forced ? '<p class="banner" role="status">' + escape(loginNotice) + '</p>' : '') +
    '<form data-form="' + mode + '">' + (forced ? '' : username) +
    (register ? '<p id="username-hint" class="hint">帳號可用 3–32 個英數字及 . _ -</p>' : '') + email + password +
    '<p class="form-error" role="alert"></p><div class="entry-actions"><button class="btn primary">' +
    (forced ? '儲存新密碼' : register ? '送出帳號申請' : '登入') + '</button>' + controls + '</div></form>');
}
function entryShell(content) {
  root.innerHTML = '<main class="login"><div class="panel entry-shell"><div class="login-card">' + brand() + content +
    '</div><div class="entry-visual" aria-hidden="true">' + icon('printer', 180) + '</div></div></main>';
}
function renderHostedEntry() {
  entryShell('<h1>連線至列印工作台</h1><p class="hint entry-description">帳號、派工和相機由工作台主機管理。</p>' +
    '<h2>成員登入</h2><p class="hint entry-description">請開啟管理員提供的工作台網址，即可申請帳號或登入。</p>' +
    '<h2>管理員首次設定</h2><p class="hint entry-description">在連接列印機的電腦啟動工作台，在同一台電腦開啟下方網址，並依畫面建立管理員。</p>' +
    '<a class="btn primary" href="http://127.0.0.1:8787/" target="_blank" rel="noopener">開啟這台電腦的工作台</a>');
}
function renderSetup() {
  entryShell('<h1>建立首位管理員</h1><p class="hint entry-description">在工作台主機的專案目錄執行 <code>npm run accounts -- setup</code>，取得一次性設定碼。</p>' +
    '<form data-form="setup">' +
    field('一次性設定碼', 'code', 'password', '', 'required minlength="32" maxlength="32" autocomplete="off"') +
    field('管理員帳號', 'username', 'text', '', 'required minlength="3" maxlength="32" pattern="[a-zA-Z0-9._\\-]{3,32}" autocomplete="username" aria-describedby="username-hint"') +
    '<p id="username-hint" class="hint">帳號可用 3–32 個英數字及 . _ -</p>' +
    field('電子郵件', 'email', 'email', '', 'required maxlength="160" autocomplete="email"') + newPasswordFields(false) +
    '<p class="form-error" role="alert"></p><div class="entry-actions"><button class="btn primary">建立管理員</button></div></form>');
}
function newPasswordFields(change) {
  return (change ? field(state.user?.passwordChange ? '臨時密碼' : '目前密碼', 'previous', 'password', '', 'required maxlength="128" autocomplete="current-password"') : '') +
    field(change ? '新密碼' : '密碼', 'password', 'password', '', 'required minlength="6" maxlength="128" autocomplete="new-password"') +
    (change ? field('確認新密碼', 'passwordAgain', 'password', '', 'required minlength="6" maxlength="128" autocomplete="new-password"') : '') +
    '<p class="hint">密碼至少 6 個字元。</p>';
}
function render() {
  for (const stop of cameraPlayers) stop();
  cameraPlayers = [];
  if (section === 'preview' && !modal.open) clearModelPreview();
  if (state.needsSetup) return renderSetup();
  if (!state.user || state.user.passwordChange) return renderEntry();
  const pending = state.jobs.filter((j) => j.status === 'pending').length;
  const unread = state.notices.filter((n) => !n.read).length;
  const newAccounts = state.accounts?.filter((a) => a.status === 'pending').length || 0;
  const nav = (admin() ? Object.keys(pages) : ['overview', 'jobs', 'preview', 'live', 'notices']).map((key) => {
    const [label, glyph] = pages[key];
    const count = key === 'jobs' && admin() ? pending : key === 'notices' ? unread : key === 'accounts' ? newAccounts : 0;
    return '<button data-action="nav" data-id="' + key + '" ' + (section === key ? 'aria-current="page"' : '') + '>' + icon(glyph, 22) +
      '<span>' + label + '</span>' + (count ? '<span class="count">' + count + '</span>' : '') + '</button>';
  }).join('');
  const noticeButton = '<button class="icon-button" aria-label="通知中心' + (unread ? '，' + unread + ' 則未讀' : '') +
    '" data-action="nav" data-id="notices">' + icon('bell', 18) + (unread ? '<i class="dot"></i>' : '') + '</button>';
  const cameraOverview = section === 'live' && selectedCamera === 'all' && (liveSource === 'camera' || !liveState().youtube);
  root.innerHTML = '<div class="shell' + (cameraOverview ? ' camera-workspace' : '') + '"><aside class="sidebar">' + brand() + '<nav class="nav" aria-label="主要導覽">' + nav +
    '</nav><div class="side-bottom"><div class="person"><span class="avatar">' + escape(state.user.name.slice(0, 1)) +
    '</span><div><strong>' + escape(state.user.name) + '</strong><small>' + (admin() ? '管理員' : '申請人') + '</small></div>' +
    '<button class="icon-button account-button" title="帳號選單" aria-label="帳號選單" data-action="my-account">' + icon('user', 18) + '</button>' +
    '</div></div></aside><div class="workspace"><header class="topbar"><div class="crumb"><span>工作台</span>' + icon('chevron', 14) +
    '<strong>' + pages[section][0] + '</strong></div><div class="top-actions">' + noticeButton + '</div></header><main>' +
    pageContent() + '</main></div></div>';
  for (const feed of root.querySelectorAll('.camera-feed')) {
    cameraPlayers.push(playCamera(feed, feed.nextElementSibling));
  }
  if (section === 'live') updateCameraIndicators();
}
function pageContent() {
  const heading = (title, desc, action = '') => '<div class="headline"><div><h1>' + title + '</h1><p>' + desc + '</p></div>' + action + '</div>';
  const newButton = canSubmitJob() ? btn(admin() ? '新增申請' : '上傳列印件', 'new', 'primary', 'plus') : '';
  switch (section) {
    case 'overview': {
      const watchLive = btn('觀看直播', 'nav', '', 'camera', 'live');
      return (admin() ? overviewHero(newButton, watchLive) : heading('我的列印', canSubmitJob() ? '送出新申請或查看目前的列印進度。' : submissionPaused,
        '<div class="section-actions">' + newButton + watchLive + '</div>')) +
        metricCards() + (admin() ? panel('機台狀態', machineCards(overviewMachines()),
          '<div class="section-actions">' + fleetStatus() + quiet('機台管理', 'nav', 'machines') + '</div>') : '') +
        panel('最近申請', jobsPanel(), quiet('所有申請', 'nav', 'jobs'));
    }
    case 'jobs':
      return heading('列印申請', admin() ? '審核、排程與派工。' : canSubmitJob() ? '查看你的送件與審核結果。' : submissionPaused, newButton) + jobsPanel();
    case 'preview':
      return heading('模型預覽', '直接開啟 STL、OBJ 或 3MF 查看模型。') + modelTool();
    case 'schedule':
      return heading('機台排程', '依機台查看預估起迄時間。時間均為台灣時間。') + laneCards();
    case 'machines': {
      const description = canControlMachines() ? '查看各機台的狀態與控制選項。' :
        state.integration ? '查看機台即時狀態。遠端控制與自動派工尚未啟用。' : '請先在 Mac mini 設定 Bambuddy 連線。';
      return heading('機台管理', description, btn('更新狀態', 'refresh', '', 'refresh')) + machineCards();
    }
    case 'accounts':
      return heading('帳號權限管理', '核准帳號後，點「設定權限」即可調整角色和上傳列印件。') + accountsPanel();
    case 'live':
      return '<div class="live-page">' + livePage() + '</div>';
    default:
      return heading('通知中心', '查看審核與派工進度。', state.notices.some((n) => !n.read) ? btn('全標為已讀', 'read') : '') + notices();
  }
}
function metricCards() {
  const cards = [
    ['pending', '待審核', 'clock', 'yellow'], ['scheduled', '已排程', 'calendar', 'violet'],
    ['running', '列印中', 'play', 'blue'], ['done', '已完成', 'check', 'green']
  ];
  return '<div class="metrics">' + cards.map(([value, name, glyph, tone]) =>
    '<button class="metric" data-action="group" data-id="' + value + '"><span class="metric-icon ' + tone + '">' +
    icon(glyph, 21) + '</span><div><strong>' + state.jobs.filter((j) => hits(value, j.status)).length + '</strong><span>' + name + '</span></div></button>').join('') + '</div>';
}
function overviewHero(newButton, watchLive) {
  return '<section class="hero"><div class="hero-content"><p class="hero-date">' + stamp() +
    '</p><h1>派工總覽</h1><p class="hero-copy">管理 Bambu Lab 的列印申請、機台排程及直播。</p><div class="hero-actions">' +
    newButton + watchLive + '</div></div>' +
    '<div class="hero-visual" aria-hidden="true"><span></span>' + icon('printer', 142) + '</div></section>';
}
function overviewMachines() {
  return state.machines.filter((p) => profileFor(p.id)?.enabled || p.state !== 'unconfigured');
}
function fleetStatus() {
  const fleet = overviewMachines();
  const ready = fleet.filter((p) => ['idle', 'running', 'paused', 'clear'].includes(p.state)).length;
  return '<span class="fleet-count">' + ready + ' / ' + fleet.length + ' 台可連線</span>';
}
function percent(value) { return Math.max(0, Math.min(100, Number(value) || 0)); }
function filamentReadout(machine, limit = Infinity, prioritizeActive = false) {
  const filaments = machine?.filaments;
  const trays = filaments?.trays ?? [];
  const heading = '<span class="filament-heading">目前耗材</span>';
  if (!trays.length) {
    return '<div class="filament-readout">' + heading + '<span class="filament-missing">' +
      (machine?.state === 'offline' ? '機台離線，暫無資料' : '尚未收到耗材資料') + '</span></div>';
  }
  const active = ['running', 'paused'].includes(machine.state) ?
    trays.find((tray) => tray.slot === filaments.activeSlot && !tray.empty) : null;
  const list = active && (prioritizeActive || trays.indexOf(active) >= limit) ?
    [active, ...trays.filter((tray) => tray !== active)] : trays;
  const slots = list.slice(0, limit).map((tray) => {
    const isActive = tray === active;
    const swatch = !tray.empty && /^#[a-f0-9]{6}$/i.test(tray.color || '') ?
      '<span class="filament-color" role="img" aria-label="耗材顏色 ' + tray.color + '" style="--filament-color:' + tray.color + '"></span>' : '';
    const material = tray.empty ? '空槽' : tray.material || '材質未回報';
    const label = tray.kind === 'external' ? '外掛料盤設定' : tray.slot;
    return '<li class="filament-chip' + (tray.empty ? ' empty' : '') + (isActive ? ' active' : '') + '">' +
      escape(label) + swatch + '<strong>' + escape(material) + '</strong>' + (isActive ? '<span>使用中</span>' : '') + '</li>';
  }).join('');
  const more = trays.length > limit ? '<li class="filament-chip empty">另有 ' + (trays.length - limit) + ' 槽</li>' : '';
  return '<div class="filament-readout">' + heading + '<ul class="filament-list">' + slots + more + '</ul></div>';
}
function machineCards(machines = state.machines) {
  if (!machines.length) return '<p class="panel empty-state">目前沒有啟用的機台。</p>';
  return '<div class="printer-grid">' + machines.map((p) => {
    const pct = p.progress == null ? '' : percent(p.progress);
    const profile = profileFor(p.id);
    const meta = p.job || (p.state === 'clear' ? '等待取件確認' : p.volume);
    return '<article class="printer-card"><div class="machine-portrait"><span class="machine-number">#' + p.number + '</span>' +
      icon('printer', 78) + '</div><div class="machine-info"><div class="machine-title"><h3>' +
      machineName(p) + '</h3><span class="tag machine ' + escape(p.state) + '">' + escape(machineStates[p.state]) +
      '</span></div><div class="feed-meta">' + icon('spool', 16) + '<span>' + feedLabel(profile) +
      '</span>' + (profile?.enabled ? '' : '<span class="inactive-label">暫停接單</span>') +
      '</div>' + filamentReadout(p, 3) + '<div class="machine-meta"><span title="' + escape(meta) + '">' + escape(meta) + '</span><span>' +
      (pct === '' ? '' : pct + '%') + '</span></div><div class="progress ' + (pct === '' ? 'empty' : '') +
      '"><span style="width:' + (pct || 0) + '%"></span></div><div class="machine-actions">' +
      btn(canControlMachines() ? '機台控制' : '機台詳情', 'machine', '', 'printer', p.id) + btn('監看', 'camera-open', '', 'camera', p.id) + '</div></div></article>';
  }).join('') + '</div>';
}
function updateCameraIndicators() {
  const machines = liveState().machines ?? state.machines ?? [];
  const byId = new Map(machines.map((machine) => [machine.id, machine]));
  for (const tile of root.querySelectorAll('[data-camera-tile]')) {
    const machine = byId.get(tile.dataset.cameraTile);
    const fault = cameraFault(machine);
    const stateName = fault ? 'failed' : machine?.state || 'unconfigured';
    const tag = fault ? styleCounter('failed', { failed: '列印異常' }) : styleCounter(stateName, machineStates);
    const progress = machine?.progress == null ? '' : percent(machine.progress) + '%';
    const detail = fault || progress;
    const indicator = tile.querySelector('.camera-indicator');
    const content = tag + (detail ? '<small>' + escape(detail) + '</small>' : '');
    if (indicator.innerHTML !== content) indicator.innerHTML = content;
    const material = tile.querySelector('[data-camera-filaments]');
    if (material) {
      const overview = selectedCamera === 'all';
      const readout = filamentReadout(machine, overview ? 5 : Infinity, overview);
      if (material.innerHTML !== readout) material.innerHTML = readout;
    }
    tile.classList.toggle('has-fault', Boolean(fault));
  }
  for (const button of root.querySelectorAll('.camera-choice')) {
    const fault = button.dataset.id === 'all' ? machines.some(cameraFault) : cameraFault(byId.get(button.dataset.id));
    button.classList.toggle('has-fault', Boolean(fault));
  }
  cameraAlarm.update(machines);
}
function cameraView(printer, live) {
  const available = live.available.includes(printer.id);
  const label = machineName(printer);
  let view;
  if (available && cameraPlaying) {
    const path = cameraKey(printer.id, 'snapshot') + '?inline=1';
    view = '<img class="camera-feed" hidden data-src="' + path +
      '" alt="' + label + ' 即時相機畫面"><div class="player-empty camera-message" role="status">' +
      icon('camera', 28) + '<strong>相機連線中</strong><span></span></div>';
  } else {
    const message = available ? '已暫停觀看' : !admin() && !live.allowMembers ? '管理員限定' : '相機尚未設定';
    view = '<div class="player-empty">' + icon('camera', 28) + '<strong>' + message + '</strong></div>';
  }
  return '<section class="camera-tile" data-camera-tile="' + printer.id + '"><header><h2>' + label + '</h2><div class="camera-indicator" role="status"></div>' +
    '</header><div class="camera-view">' + view + '</div>' +
    (admin() || live.allowMembers ? '<div data-camera-filaments></div>' : '') + '</section>';
}
function livePage() {
  const live = liveState();
  const printer = printers.find((p) => p.id === selectedCamera);
  const youtube = live.youtube;
  const cameraTab = liveSource === 'camera' || !youtube;
  const settings = admin() ? btn('直播設定', 'live-settings', '', 'settings') : '';
  const heading = '<div class="live-heading"><h1>直播監看</h1>' + (cameraTab ? '' : settings) + '</div>';
  const sources = youtube ? '<div class="source-picker" aria-label="直播來源">' +
    ['camera', 'youtube'].map((source) => '<button class="btn" data-action="source" data-id="' + source + '" aria-pressed="' +
    (liveSource === source) + '">' + icon(source, 18) + (source === 'camera' ? '機台相機' : 'YouTube 直播') + '</button>').join('') +
    '</div>' : '';
  const nav = youtube || admin() || live.allowMembers ? '<div class="live-source-bar">' + sources +
    btn('在 YouTube 觀看', 'watch-youtube', 'youtube-link', 'youtube') + '</div>' : '';
  if (!cameraTab) {
    const video = youtube.videoId ?
      '<iframe title="YouTube 直播播放器" src="https://www.youtube-nocookie.com/embed/' + escape(youtube.videoId) +
      '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>' :
      '<div class="player-empty"><strong>已設定頻道直播</strong></div>';
    return heading + nav + '<section class="panel live-player"><div class="camera-view">' + video + '</div></section>';
  }
  const buttons = [['all', '四機總覽'], ...printers.map((p) => [p.id, machineName(p)])];
  const tabs = '<div class="source-picker camera-tabs" role="group" aria-label="相機畫面">' + buttons.map(([id, label]) =>
    '<button class="btn camera-choice" data-action="camera-choose" data-id="' + id + '" aria-pressed="' +
    (selectedCamera === id) + '">' + label + '</button>').join('') + '</div>';
  const viewed = printer ? [printer] : printers;
  const available = viewed.some(({ id }) => live.available.includes(id));
  const actions = available ?
      btn(cameraPlaying ? '暫停觀看' : '繼續監看', 'camera-toggle', '', cameraPlaying ? 'pause' : 'play') +
      btn('重新連線', 'camera-retry', '', 'refresh') +
      (printer ? '<a class="btn" href="' + cameraKey(printer.id, 'snapshot') + '">' + icon('download', 17) + '擷取畫面</a>' : '') : '';
  const full = available && cameraPlaying ? btn('全螢幕', 'camera-full', '', 'fullscreen') : '';
  const sound = live.machines?.length ?
    '<button type="button" class="btn" data-action="camera-sound" aria-pressed="' + Boolean(cameraAlarm.enabled) +
      '">' + (cameraAlarm.enabled ? '關閉警報音' : '啟用警報音') + '</button>' : '';
  return heading + nav + '<div class="camera-toolbar">' + tabs + '<div class="live-controls">' + full + actions + sound + settings + '</div></div>' +
    '<div class="camera-screen' + (printer ? '' : ' all-cameras') + '">' + viewed.map((p) => cameraView(p, live)).join('') +
    btn('退出全螢幕', 'camera-full', 'camera-exit', 'close') + '</div>';
}
function openLiveSettings() {
  const live = liveState();
  const configured = Object.hasOwn(live, 'configuredYoutube') ? live.configuredYoutube : live.youtube;
  dialog('直播設定', form('live-settings',
    field('備用 YouTube 直播網址', 'youtube', 'url', configured?.url, 'maxlength="500" placeholder="https://www.youtube.com/live/…"') +
    '<p class="hint">OBS 連結 YouTube 帳號後，工作台會優先使用 OBS 目前推流的場次。</p>' +
    '<label class="inline-check"><input name="allowMembers" type="checkbox" ' + (live.allowMembers ? 'checked' : '') +
    '>允許登入的申請人查看四台機台的內網相機</label>' +
    '<p class="hint">YouTube 的觀看權限取決於直播在 YouTube 的設定。</p>', '儲存直播設定'));
}
function jobsPanel() {
  return '<div class="panel"><div class="toolbar"><div class="filters">' + Object.entries(filters).map(([value, name]) =>
    '<button class="filter" data-action="filter" data-id="' + value + '" aria-pressed="' + (filter === value) + '">' + name + '</button>').join('') +
    '</div><label class="search">' + icon('search', 16) + '<input aria-label="搜尋列印申請" id="search" type="search" placeholder="搜尋案件" value="' +
    escape(query) + '"></label></div><div id="jobs-table">' + jobRows() + '</div></div>';
}
function jobRows() {
  const term = query.trim().toLowerCase();
  const jobs = state.jobs.filter((j) => hits(filter, j.status) && (!term || [j.id, j.title, j.by, j.account, j.material, ...j.colors].some((s) => s?.toLowerCase().includes(term))));
  const rows = section === 'overview' ? jobs.slice(0, 5) : jobs;
  if (!rows.length) return '<p class="empty-state">目前沒有符合條件的申請。</p>';
  return '<div class="table-scroll"><table><thead><tr><th>案件</th>' + (admin() ? '<th>申請人</th>' : '') +
    '<th>材料與顏色</th><th>數量</th><th>機台</th><th>狀態</th><th><span class="dim">操作</span></th></tr></thead><tbody>' +
    rows.map((j) => '<tr><td><div class="file-cell">' + fileMark() + '<div><strong>' + escape(j.title) + '</strong><small>' +
      escape(j.id) + '</small></div></div></td>' + (admin() ? '<td>' + escape(j.by) + (j.account ? '<small class="account-handle">@' + escape(j.account) + '</small>' : '') + '</td>' : '') +
      '<td><span class="swatches">' + j.colors.map(swatch).join('') + '</span>' + escape(j.material + ' · ' + j.colors.join('、')) +
      '</td><td>' + j.quantity + ' 件</td><td>' + model(j.plan?.printer) + '</td><td>' + styleCounter(j.status, statuses) + '</td><td>' +
      quiet(j.status === 'pending' && admin() ? '審核' : '查看', 'job', j.id) + '</td></tr>').join('') + '</tbody></table></div>';
}
function laneCards() {
  return '<div class="schedule-grid">' + printers.map((p) => {
    const jobs = state.jobs.filter((j) => j.plan?.printer === p.id && (scheduled.includes(j.status) || active.includes(j.status))).sort((a, b) => a.plan.start.localeCompare(b.plan.start));
    return '<section class="panel lane"><h3>' + p.model + '</h3>' + (jobs.length ? jobs.map((j) =>
      '<button class="lane-job" data-action="job" data-id="' + escape(j.id) + '"><strong>' + escape(j.title) + '</strong><span>' +
      dateLabel(j.plan.start) + ' – ' + dateLabel(j.plan.end) + ' · ' + j.plan.plates + ' 盤 · ' + statuses[j.status] + '</span></button>').join('') :
      '<p class="dim">目前沒有排程。</p>') + '</section>';
  }).join('') + '</div>';
}
function notices() {
  return '<div class="panel notice-list">' + (state.notices.length ? state.notices.map((n) => {
    const account = n.job.startsWith('account:');
    const id = account ? n.job.slice(8) : n.job;
    return '<button data-action="' + (account ? 'account-record' : 'job') + '" data-id="' + escape(id) + '">' +
      (account ? '<span class="file-glyph">' + icon('badge', 19) + '</span>' : fileMark()) +
      '<span><strong>' + escape(n.title) + '</strong><small>' + dateLabel(n.date) + (n.read ? '' : ' · 未讀') + '</small></span></button>';
  }).join('') : '<p class="empty-state">目前沒有通知。</p>') + '</div>';
}
function accountsPanel() {
  return '<div class="panel"><div class="toolbar"><div class="filters">' +
    Object.entries({ all: '全部', ...accountStatuses }).map(([key, label]) => {
      const total = state.accounts.filter((a) => key === 'all' || a.status === key).length;
      return '<button class="filter" data-action="account-filter" data-id="' + key + '" aria-pressed="' +
        (accountFilter === key) + '">' + label + ' <span class="filter-count">' + total + '</span></button>';
    }).join('') + '</div><label class="search">' + icon('search', 16) +
    '<input aria-label="搜尋帳號" id="account-search" type="search" placeholder="帳號或信箱" value="' +
    escape(accountQuery) + '"></label></div><div id="account-results">' + accountRows() + '</div></div>';
}
function accountRows() {
  const term = accountQuery.trim().toLowerCase();
  const rows = state.accounts.filter((a) => (accountFilter === 'all' || a.status === accountFilter) &&
    (!term || [a.username, a.name, a.email].some((value) => value?.toLowerCase().includes(term))));
  if (!rows.length) return '<p class="empty-state">目前沒有符合條件的帳號。</p>';
  return '<div class="table-scroll"><table class="accounts-table"><thead><tr><th>帳號</th><th>帳號狀態</th><th>角色</th><th>上傳列印件</th><th>操作</th></tr></thead><tbody>' +
    rows.map((a) => {
      const approved = a.status === 'approved';
      const caption = [a.name !== a.username ? '@' + a.username : '', a.email].filter(Boolean).join(' · ');
      const permission = approved ?
        '<span class="tag ' + (a.canSubmit ? 'idle' : 'paused') + '">' + submissionStatus(a.canSubmit) + '</span>' :
        '<span class="dim">' + (a.status === 'disabled' ? '停用期間無法上傳' : '核准後可設定') + '</span>';
      const edit = approved && state.accountPermissionChanges ? btn('設定權限', 'account-permissions', '', '', a.username) : '';
      return '<tr><td><div class="file-cell"><span class="file-glyph">' + icon('badge', 20) +
        '</span><div><strong>' + escape(a.name) + '</strong>' + (caption ? '<small>' + escape(caption) + '</small>' : '') +
        '</div></div></td><td data-account-label="帳號狀態">' + styleCounter(a.status, accountStatuses) +
        '</td><td data-account-label="角色">' + accountRoles[a.role] +
        '</td><td data-account-label="上傳列印件">' + permission + '</td><td><div class="account-controls">' + edit +
        quiet(a.status === 'pending' ? '審核帳號' : '查看帳號', 'account-record', a.username) + '</div></td></tr>';
    }).join('') + '</tbody></table></div>';
}
const accountActions = { approve: '核准帳號', reject: '退回申請', disable: '停用帳號', restore: '恢復帳號', reset: '重設密碼' };
function openAccount(username) {
  const entry = accountFor(username);
  if (!entry) return inform('找不到這筆帳號資料');
  const buttons = entry.role === 'admin' ? [] :
    ({ pending: ['reject', 'approve'], rejected: ['approve'], approved: ['reset', 'disable'], disabled: ['restore'] })[entry.status];
  const edit = state.accountPermissionChanges && entry.status === 'approved' ?
    btn('設定權限', 'account-permissions', 'primary', '', username) : '';
  const details = pair('帳號', '@' + entry.username) + pair('角色', accountRoles[entry.role]) +
    pair('電子郵件', entry.email) +
    (entry.status === 'approved' ? pair('上傳列印件', submissionStatus(entry.canSubmit)) : '') +
    pair('送審時間', dateLabel(entry.registeredAt)) + pair('最近審核時間', dateLabel(entry.reviewedAt)) +
    (entry.reviewedBy ? pair('審核人員', accountFor(entry.reviewedBy)?.name || entry.reviewedBy) : '') +
    (entry.reviewNote ? pair('審核備註', entry.reviewNote) : '');
  dialog(entry.name + ' 的帳號', '<div class="job-status">' + styleCounter(entry.status, accountStatuses) +
    '</div><dl class="details">' + details + '</dl><div class="dialog-actions">' +
    buttons.map((action) => btn(accountActions[action], 'account-decision',
      ['approve', 'restore'].includes(action) ? 'primary' : ['reject', 'disable'].includes(action) ? 'danger' : '',
      action === 'reset' ? 'key' : '', username + '/' + action)).join('') + edit + '</div>');
}
function accountReview(id) {
  const [username, action] = id.split('/');
  const entry = accountFor(username);
  const messages = {
    approve: '核准後，此人可以登入並提交列印申請。',
    reject: '對方使用正確密碼登入時，將看到退回原因。',
    disable: '此帳號會立即登出，原有列印紀錄可繼續查閱。',
    restore: '恢復後，此人可使用原密碼登入。',
    reset: '系統會撤銷現有登入並產生臨時密碼。請透過私下管道交給對方。'
  };
  const note = action === 'reset' ? '' : '<label>' + (action === 'reject' ? '退回原因' : '備註（選填）') +
    '<textarea name="note" maxlength="300" rows="2"' + (action === 'reject' ? ' required' : '') + '></textarea></label>';
  const applicant = entry.name === username ? '@' + username : entry.name + ' · @' + username;
  dialog(accountActions[action], form('account-decision', '<p class="banner">' + escape(applicant) +
    '</p><p class="hint">' + messages[action] + '</p>' + note, '確認' + accountActions[action], id));
}
function openAccountPermissions(username) {
  const entry = accountFor(username);
  if (entry?.status !== 'approved') return inform('只能變更已核准且使用中的帳號權限');
  const account = entry.name === username ? '@' + username : entry.name + ' · @' + username;
  const memberPermission = String(entry.memberCanSubmit ?? entry.canSubmit);
  const lastAdmin = entry.role === 'admin' && !state.accounts.some((a) => a.username !== username && a.role === 'admin' && a.status === 'approved');
  const memberRole = lastAdmin ? '<option value="user" disabled>一般成員</option>' : option('user', accountRoles.user, entry.role);
  dialog('設定帳號權限', form('account-permissions',
    '<div class="banner permission-account"><strong>' + escape(account) + '</strong>' +
    (entry.email ? '<span>' + escape(entry.email) + '</span>' : '') + '</div>' +
    '<label>角色<select name="role">' + memberRole + option('admin', accountRoles.admin, entry.role) + '</select></label>' +
    (lastAdmin ? '<p class="hint">至少要保留一位管理員。你可以先把另一個已核准的帳號設為管理員。</p>' : '') +
    '<label data-member-upload>上傳列印件<select name="canSubmit">' +
    option('true', '允許上傳', memberPermission) + option('false', '暫停上傳', memberPermission) + '</select></label>' +
    '<p class="hint" data-admin-upload>管理員可以上傳列印件、審核案件及管理帳號。</p>' +
    '<p class="hint">角色變更後需重新登入。上傳權限會立即生效。</p>', '儲存權限', username));
  updatePermissionForm(modal.querySelector('form[data-form="account-permissions"]'));
}
function updatePermissionForm(fields) {
  const isAdmin = fields.elements.role.value === 'admin';
  fields.querySelector('[data-member-upload]').hidden = isAdmin;
  fields.elements.canSubmit.disabled = isAdmin;
  fields.querySelector('[data-admin-upload]').hidden = !isAdmin;
}
function myAccount() {
  const displayName = state.user.name === state.user.username ? '' : pair('顯示名稱', state.user.name);
  dialog('我的帳號', '<dl class="details">' + pair('帳號', '@' + state.user.username) + displayName +
    '</dl><div class="dialog-actions">' + btn('登出', 'logout', '', 'exit') +
    btn('更改密碼', 'change-password', 'primary', 'key') + '</div>');
}
function machineSettings(id) {
  const profile = profileFor(id);
  dialog(model(id) + ' 設定', form('machine-settings',
    '<label class="inline-check"><input type="checkbox" name="enabled"' + (profile.enabled ? ' checked' : '') + '>開放安排新排程與派工</label>' +
    '<label>送料方式<select name="feeding">' + option('external', '外掛料盤（單色）', profile.ams ? 'ams' : 'external') +
    option('ams', '已安裝 AMS', profile.ams ? 'ams' : 'external') + '</select></label>' +
    '<p class="hint">外掛料盤一次使用一種顏色。派工前請在機台裝好本單指定的材料與顏色。</p>', '儲存機台設定', id));
}
function dialog(title, content) {
  if (modal.querySelector('.mesh-slot')) clearModelPreview();
  modal.innerHTML = '<div class="dialog-head"><h2 id="dialog-title">' + escape(title) + '</h2><button type="button" class="icon-button" aria-label="關閉" data-action="close">' + icon('close', 18) + '</button></div><div class="dialog-body">' + content + '</div>';
  if (!modal.open) modal.showModal();
}
function form(type, content, label, id = '') {
  return '<form data-form="' + type + '" data-id="' + escape(id) + '">' + content + '<p class="form-error" role="alert"></p>' +
    '<div class="dialog-actions">' + btn('取消', 'close') + '<button class="btn primary">' + label + '</button></div></form>';
}
function newJob() {
  if (!canSubmitJob()) return inform(submissionPaused);
  const limit = state.maxColors ?? 4;
  if (!limit) return inform('目前沒有機台開放接單');
  const colorType = limit === 1 ? 'radio' : 'checkbox';
  dialog('新增列印申請', form('new',
    field('案件名稱', 'title', 'text', '', 'required maxlength="80" placeholder="例如 相機固定座"') +
    '<label class="mesh-file">模型檔<input type="file" name="file" accept=".stl,.3mf,.obj" required></label><p class="hint">STL、3MF 或 OBJ，單檔上限 20 MB。選檔後可立即預覽。</p>' +
    '<section class="mesh-slot" data-model-preview="upload" hidden></section>' +
    '<div class="form-grid"><label>材料<select name="material" required><option value="">選擇材料</option>' +
    materials.map((m) => option(m, m)).join('') + '</select></label>' + field('成品數量', 'quantity', 'number', 1, 'required min="1" max="100"') + '</div>' +
    '<fieldset><legend>顏色（' + (limit === 1 ? '單色' : '最多 4 種') + '）</legend><div class="colors">' +
    colors.map(([name]) => '<label class="color-choice"><input type="' + colorType + '" name="color" value="' + name + '">' + swatch(name) + name + '</label>').join('') +
    '</div></fieldset><label id="custom-color" hidden>自訂色名或色碼<input name="custom" maxlength="24" placeholder="例如 冰藍或 #ABCDEF"></label>' +
    field('希望完成時間（選填，台灣時間）', 'due', 'datetime-local') +
    '<label>備註（選填）<textarea name="note" rows="2" maxlength="500" placeholder="可補充多色配置或用途。"></textarea></label>', '送出申請'));
}
const pair = (label, value) => '<div><dt>' + label + '</dt><dd>' + escape(value || '—') + '</dd></div>';
function openJob(id) {
  const j = state.jobs.find((item) => item.id === id);
  if (!j) return inform('找不到這筆申請');
  let actions = '';
  if (admin()) {
    if (j.status === 'pending') actions = btn('退回', 'reject', 'danger', '', id) + btn('核准', 'approve', 'primary', 'check', id);
    if (['approved', 'scheduled'].includes(j.status)) actions = btn(j.plan ? '修改排程' : '安排機台', 'plan', j.plan ? '' : 'primary', 'calendar', id) +
      (j.plan && canControlMachines() ? btn('派工至機台', 'dispatch', 'primary', 'play', id) : '');
    if (j.status === 'verify') actions = btn('核對派工', 'reconcile', 'primary', '', id);
  }
  const applicant = admin() ? accountFor(j.account) : null;
  const identity = admin() && j.account ? pair('申請帳號', '@' + j.account) +
    pair('聯絡信箱', applicant?.email) : '';
  const details = pair('申請人', j.by) + identity + pair('案件編號', j.id) + pair('材料', j.material) + pair('顏色', j.colors.join('、')) +
    pair('成品數量', j.quantity + ' 件') + pair('希望完成（台灣時間）', dateLabel(j.due)) + pair('模型檔', j.filename) +
    pair('送件時間', dateLabel(j.created)) + (j.plan ? pair('指定機台', model(j.plan.printer)) + pair('盤數', j.plan.plates + ' 盤，每盤 ' + j.plan.perPlate + ' 件') +
    pair('預計開始', dateLabel(j.plan.start)) + pair('預計完成', dateLabel(j.plan.end)) : '') +
    (j.reviewedBy ? pair('審核人員', j.reviewedBy) + pair('審核時間', dateLabel(j.reviewedAt)) : '') +
    (j.review ? pair('審核備註', j.review) : '') + (j.queueIds?.length && admin() ? pair('機台佇列編號', j.queueIds.join('、')) : '');
  const file = '<a class="btn" href="./api/jobs/' + encodeURIComponent(id) + '/file">' + icon('download', 16) + '下載模型檔</a>';
  const preview = btn('預覽模型', 'preview-job', '', 'box', id);
  dialog(j.title, '<div class="job-status">' + styleCounter(j.status, statuses) + '</div><dl class="details">' + details + '</dl>' +
    (j.note ? '<p class="hint job-note">' + escape(j.note) + '</p>' : '') +
    (j.dispatchError && admin() ? '<p class="banner">' + escape(j.dispatchError) + '</p>' : '') +
    '<section class="mesh-slot" data-model-preview="job" hidden></section>' +
    '<div class="dialog-actions">' + preview + file + actions + '</div>');
}
function review(action, id) {
  const job = state.jobs.find((j) => j.id === id);
  if (!job) return;
  const reject = action === 'reject';
  dialog((reject ? '退回' : '核准') + '「' + job.title + '」', form(action,
    '<label>' + (reject ? '退回原因' : '審核備註（選填）') + '<textarea name="review" rows="3" maxlength="500" ' + (reject ? 'required' : '') + '></textarea></label>',
    reject ? '確認退回' : '確認核准', id));
}
function plan(id) {
  const j = state.jobs.find((item) => item.id === id);
  const p = j.plan;
  const begin = p?.start || new Date(Date.now() + 3600000);
  const candidates = printers.filter(({ id }) => profileFor(id)?.enabled && (profileFor(id).ams || j.colors.length === 1));
  if (!candidates.length) return inform('目前無符合顏色需求的接單機台');
  const chosen = p?.printer || (candidates.length === 1 ? candidates[0].id : undefined);
  dialog('安排機台與時段', form('plan',
    '<p class="banner">' + escape(j.title) + ' · ' + j.quantity + ' 件 · ' + escape(j.material + '／' + j.colors.join('、')) + '</p>' +
    '<div class="form-grid"><label>指定機台<select name="printer" required><option value="">選擇機台</option>' +
    candidates.map((m) => option(m.id, m.model + (profileFor(m.id).ams ? '' : ' · 外掛料盤'), chosen)).join('') + '</select></label>' +
    field('每盤成品數', 'perPlate', 'number', p?.perPlate || j.quantity, 'min="1" max="' + j.quantity + '" required') +
    field('預計開始（台灣時間）', 'start', 'datetime-local', taipeiInput(begin), 'required') +
    field('每盤預估分鐘數', 'minutes', 'number', p?.minutes || 60, 'min="1" max="7200" required') + '</div>' +
    '<p class="hint" id="plate-estimate"></p>', '儲存排程', id));
  plateEstimate(j);
}
function plateEstimate(j) {
  const form = modal.querySelector('form');
  const units = Number(form.elements.perPlate.value);
  const minutes = Number(form.elements.minutes.value);
  form.querySelector('#plate-estimate').textContent = units > 0 && j.quantity % units === 0 ?
    '預計 ' + j.quantity / units + ' 盤，共 ' + (minutes * j.quantity / units + 10 * (j.quantity / units - 1)) + ' 分鐘，盤與盤間預留 10 分鐘清板。' :
    '總件數需能被每盤件數整除。';
}
function dispatch(id) {
  const j = state.jobs.find((item) => item.id === id);
  const profile = profileFor(j.plan.printer);
  if (!profile?.enabled) return inform('機台已暫停接單，請修改排程');
  if (!profile.ams && j.colors.length > 1) return inform('這台機器使用外掛料盤，請改排支援 AMS 的機台');
  const feed = profile.ams ?
    '<div class="form-grid"><label>送料來源<select name="feed"><option value="ams">AMS</option><option value="external">外掛料盤（單色）</option></select></label>' +
    field('AMS 槽位對應', 'mapping', 'text', '', 'maxlength="32" placeholder="例如 0 或 0,1"') + '</div>' +
    '<p class="hint">依切片中的線材索引順序輸入槽位。第一組標準 AMS 的四槽編號為 0–3。</p>' :
    '<input type="hidden" name="feed" value="external"><p class="banner">' + icon('spool', 18) +
    ' 外掛料盤 · ' + escape(j.material + '／' + j.colors[0]) + '。請確認機台已手動換上指定線材。</p>';
  dialog('確認派工', form('dispatch',
    '<p class="banner">' + escape(j.title) + ' · ' + model(j.plan.printer) + ' · ' + j.plan.plates + ' 盤，每盤 ' + j.plan.perPlate + ' 件 · ' + dateLabel(j.plan.start) + ' 起</p>' +
    '<label>管理員審查過的切片檔<input type="file" name="file" accept=".3mf" required></label><p class="hint">在 Bambu Studio／OrcaSlicer 用對應機型與噴嘴設定切片，匯出單盤 .gcode.3mf。上限 20 MB。</p>' + feed +
    '<label class="inline-check"><input type="checkbox" name="confirmed" required>我已核對切片的機型、噴嘴、材料、顏色及每盤件數，並已確認目前列印板可用。</label>' +
    '<p class="hint">排程時間是最早開印時間。機器忙碌時等待，後續各盤需等清板確認。</p>', '送入機台佇列', id));
}
function machine(id) {
  const p = state.machines.find((item) => item.id === id);
  let controls = '';
  if (canControlMachines()) {
    if (p.state === 'running') controls += btn('暫停', 'machine-command', '', '', id + '/pause');
    if (p.state === 'paused') controls += btn('繼續', 'machine-command', 'primary', 'play', id + '/resume');
    if (['running', 'paused'].includes(p.state)) controls += btn('停止', 'machine-command', 'danger', '', id + '/stop');
    if (p.state === 'clear') controls += btn('確認已清板', 'machine-command', 'primary', 'check', id + '/clear');
  }
  controls += btn('機台設定', 'machine-settings', '', 'settings', id) + btn('監看相機', 'camera-open', '', 'camera', id);
  dialog(p.model + ' 機台', '<div class="job-status">' + styleCounter(p.state, machineStates) + '</div><dl class="details">' +
    pair('機台狀態', machineStates[p.state]) + pair('送料設定', feedLabel(profileFor(id))) + pair('列印尺寸', p.volume) + pair('目前案件', p.job) +
    pair('列印進度', p.progress == null ? '—' : p.progress + '%') + pair('噴嘴溫度', p.nozzle == null ? '—' : p.nozzle + ' °C') +
    pair('熱床溫度', p.bed == null ? '—' : p.bed + ' °C') + '</dl>' +
    filamentReadout(p) + '<div class="dialog-actions">' + controls + '</div>');
}
function clearModelPreview() {
  stopPreview?.();
  stopPreview = undefined;
}
function mountPreview(host, filename, loadFile) {
  clearModelPreview();
  host.hidden = false;
  host.innerHTML = '<p class="mesh-message mesh-loading" role="status">正在載入預覽工具…</p>';
  let closed = false;
  let dispose;
  stopPreview = () => { closed = true; dispose?.(); };
  import('./mesh-viewer.mjs').then(({ startModelPreview }) => {
    if (!closed && host.isConnected) dispose = startModelPreview(host, loadFile, filename);
  }).catch(() => {
    if (closed || !host.isConnected) return;
    host.querySelector('.mesh-message').textContent = '預覽工具載入失敗，請重新整理後再試。';
  });
}
function filePreview(input, host) {
  const file = input.files?.[0];
  if (!file) {
    clearModelPreview();
    host.hidden = true;
    return;
  }
  mountPreview(host, file.name, async () => file);
}
function modelTool() {
  return '<section class="panel mesh-tool"><header class="mesh-picker"><label class="mesh-file">選擇模型檔' +
    '<input name="localModel" type="file" accept=".stl,.obj,.3mf"></label>' +
    '<p class="hint">STL、OBJ、3MF，單檔上限 20 MB。檔案只在此瀏覽器讀取。</p></header>' +
    '<section class="mesh-slot" data-model-preview="local" hidden></section>' +
    '<div class="mesh-placeholder" aria-hidden="true">' + icon('box', 42) + '<p>選擇模型以開始預覽</p></div></section>';
}
async function fileForJob(job, signal) {
  const url = new URL('api/jobs/' + encodeURIComponent(job.id) + '/file', base);
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) throw Error('無法讀取模型附件。請確認你仍有案件的查看權限。');
  return response.blob();
}

const commands = { resume: '繼續列印', pause: '暫停列印', stop: '停止列印', clear: '確認清板' };

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { action, id } = button.dataset;
  try {
    if (action === 'reload') location.reload();
    if (action === 'nav') {
      if (id === 'live') {
        selectedCamera = 'all';
        liveSource = 'camera';
        cameraPlaying = true;
      }
      go(id);
    }
    if (action === 'group') go('jobs', id);
    if (action === 'filter') {
      filter = id;
      render();
      root.querySelector('[data-action="filter"][aria-pressed="true"]')?.focus();
    }
    if (action === 'close') modal.close();
    if (action === 'new') newJob();
    if (action === 'entry') { entryMode = id; loginNotice = ''; render(); }
    if (action === 'my-account') myAccount();
    if (action === 'change-password') dialog('更改密碼', form('password', newPasswordFields(true), '儲存新密碼'));
    if (action === 'account-record' && admin()) openAccount(id);
    if (action === 'account-decision' && admin()) accountReview(id);
    if (action === 'account-permissions' && admin() && state.accountPermissionChanges) openAccountPermissions(id);
    if (action === 'account-filter' && admin()) {
      accountFilter = id;
      render();
      root.querySelector('[data-action="account-filter"][aria-pressed="true"]')?.focus();
    }
    if (action === 'machine-settings' && admin()) machineSettings(id);
    if (action === 'camera-open') {
      modal.close();
      selectedCamera = id;
      liveSource = 'camera';
      cameraPlaying = true;
      go('live');
    }
    if (action === 'watch-youtube') {
      button.disabled = true;
      try {
        const { youtube } = await api('/live/source', undefined, AbortSignal.timeout(6500));
        if (youtube) location.assign(youtube.url);
        else inform('目前沒有可用的 YouTube 直播連結。');
      } finally { button.disabled = false; }
    }
    if (action === 'source') {
      liveSource = id;
      render();
      root.querySelector('.source-picker [aria-pressed="true"]')?.focus();
    }
    if (action === 'camera-choose') {
      selectedCamera = id;
      cameraPlaying = true;
      render();
      root.querySelector('.camera-choice[aria-pressed="true"]')?.focus();
    }
    if (action === 'camera-toggle' || action === 'camera-retry') {
      cameraPlaying = action === 'camera-retry' || !cameraPlaying;
      render();
      root.querySelector('[data-action="' + action + '"]')?.focus();
    }
    if (action === 'camera-full') {
      const screen = root.querySelector('.camera-screen');
      if (document.fullscreenElement === screen) await document.exitFullscreen();
      else if (screen.classList.contains('camera-expanded')) screen.classList.remove('camera-expanded');
      else {
        try { await screen.requestFullscreen(); }
        catch { screen.classList.add('camera-expanded'); }
      }
    }
    if (action === 'camera-sound') {
      button.disabled = true;
      try {
        if (cameraAlarm.enabled) await cameraAlarm.disable();
        else await cameraAlarm.enable();
        button.textContent = cameraAlarm.enabled ? '關閉警報音' : '啟用警報音';
        button.setAttribute('aria-pressed', Boolean(cameraAlarm.enabled));
      } finally { button.disabled = false; }
    }
    if (action === 'live-settings' && admin()) openLiveSettings();
    if (action === 'job') openJob(id);
    if (action === 'preview-job') {
      const job = state.jobs.find((item) => item.id === id);
      const host = modal.querySelector('[data-model-preview="job"]');
      if (job && host) {
        mountPreview(host, job.filename, (signal) => fileForJob(job, signal));
        host.scrollIntoView({ block: 'nearest' });
      }
    }
    if (action === 'approve' || action === 'reject') review(action, id);
    if (action === 'plan') plan(id);
    if (action === 'dispatch') dispatch(id);
    if (action === 'reconcile') dialog('核對機台佇列', form('reconcile',
      '<p class="hint">請在 Bambuddy 核對案件的機台、檔案與盤數。若已有任務，填寫全部佇列編號。只有確認完全沒有任何任務時，才可留空解鎖重派。</p>' +
      field('佇列編號（逗號分隔）', 'ids', 'text', '', 'maxlength="1200"') +
      '<label class="inline-check"><input type="checkbox" name="confirmed" required>我已核對 Bambuddy 佇列。</label>', '儲存核對結果', id));
    if (action === 'machine') machine(id);
    if (action === 'machine-command') {
      const [printer, command] = id.split('/');
      const warning = command === 'clear' ? '請確認上件成品與殘料已移除，清板後機台可能開始下一盤。' : '此操作會套用到機台目前的列印。';
      dialog(model(printer) + ' · ' + commands[command], form('machine', '<label class="inline-check"><input type="checkbox" name="confirmed" required>' + warning + '</label>', commands[command], id));
    }
    if (action === 'read') { await api('/notices/read', {}); await refresh(); }
    if (action === 'refresh') { await refresh(); inform('已更新機台狀態'); }
    if (action === 'logout') {
      await api('/logout', {});
      await cameraAlarm.disable();
      cameraAlarm.update([]);
      modal.close();
      section = 'overview';
      entryMode = 'login';
      loginNotice = '';
      await refresh();
    }
  } catch (error) { inform(error.message); }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') root.querySelector('.camera-expanded')?.classList.remove('camera-expanded');
});
document.addEventListener('change', (event) => {
  if (event.target.name === 'role' && event.target.form?.dataset.form === 'account-permissions') {
    updatePermissionForm(event.target.form);
  }
  if (event.target.name === 'localModel') filePreview(event.target, root.querySelector('[data-model-preview="local"]'));
  if (event.target.name === 'file' && event.target.form?.dataset.form === 'new') {
    filePreview(event.target, modal.querySelector('[data-model-preview="upload"]'));
  }
  if (event.target.name === 'color') {
    const select = modal.querySelector('[value="自訂"]');
    modal.querySelector('#custom-color').hidden = !select.checked;
    modal.querySelector('[name="custom"]').required = select.checked;
  }
  if (event.target.name === 'feed') {
    modal.querySelector('[name="mapping"]').disabled = event.target.value === 'external';
  }
});
document.addEventListener('input', (event) => {
  if (event.target.id === 'account-search') {
    accountQuery = event.target.value;
    root.querySelector('#account-results').innerHTML = accountRows();
  }
  if (event.target.id === 'search') {
    query = event.target.value;
    root.querySelector('#jobs-table').innerHTML = jobRows();
  }
  const target = event.target.form;
  if (target?.dataset.form === 'plan' && ['perPlate', 'minutes'].includes(event.target.name)) plateEstimate(state.jobs.find((j) => j.id === target.dataset.id));
});
document.addEventListener('submit', async (event) => {
  const target = event.target;
  if (!target.dataset.form) return;
  event.preventDefault();
  const type = target.dataset.form;
  const id = target.dataset.id;
  const data = new FormData(target);
  const input = Object.fromEntries(data);
  input.confirmed = input.confirmed === 'on';
  const submit = target.querySelector('button:not([type="button"])');
  const error = target.querySelector('.form-error');
  error.textContent = '';
  submit.disabled = true;
  try {
    let result;
    if (type === 'password' && input.password !== input.passwordAgain) throw Error('兩次密碼輸入不同');
    if (type === 'new') {
      input.colors = data.getAll('color').map((c) => c === '自訂' ? input.custom : c);
      data.set('colors', JSON.stringify(input.colors));
      await api('/jobs', data);
      section = 'jobs';
      filter = 'all';
      query = '';
    } else if (type === 'login' || type === 'setup') {
      const { code, username, email, password } = input;
      await api('/' + type, type === 'setup' ? { code, username, email, password } : { username, password });
      section = 'overview';
      loginNotice = '';
    } else if (type === 'register') {
      await api('/register', { username: input.username, email: input.email, password: input.password });
      entryMode = 'login';
      loginName = input.username;
      loginNotice = '帳號申請已送出。請等管理員核准後再登入。';
    } else if (type === 'password') await api('/account/password', { previous: input.previous, password: input.password });
    else if (type === 'account-decision') result = await api('/accounts/' + id, { note: input.note || '' });
    else if (type === 'account-permissions') {
      const changes = { role: input.role, ...(input.role === 'user' ? { canSubmit: input.canSubmit === 'true' } : {}) };
      result = await api('/accounts/' + id + '/permissions', changes);
      if (result.roleChanged && state.user?.username === id) {
        section = 'overview';
        entryMode = 'login';
        loginName = id;
        loginNotice = '你的帳號權限已變更，請重新登入。';
      }
    } else if (type === 'machine-settings') await api('/machines/' + id + '/settings', { enabled: input.enabled === 'on', ams: input.feeding === 'ams' });
    else if (type === 'live-settings') await api('/live/settings', { youtube: input.youtube, allowMembers: input.allowMembers === 'on' });
    else if (type === 'machine') await api('/machines/' + id, input);
    else if (type === 'dispatch') await api('/jobs/' + id + '/dispatch', data);
    else await api('/jobs/' + id + '/' + type, input);
    modal.close();
    await refresh();
    if (result?.temporaryPassword) {
      dialog('臨時密碼已產生', '<p class="hint">請複製後以私下管道交給對方。此密碼只在這裡顯示一次。</p>' +
        field('臨時密碼', 'temporary', 'text', result.temporaryPassword, 'readonly autocomplete="off"') +
        '<div class="dialog-actions">' + btn('關閉', 'close', 'primary') + '</div>');
    } else if (!['login', 'register'].includes(type)) inform(({setup:'管理員帳號已建立', new:'申請已送出', approve:'已核准申請', reject:'已退回申請', plan:'排程已儲存', dispatch: '已送入機台佇列', reconcile: '核對結果已儲存', 'live-settings': '直播設定已儲存', 'account-decision': '帳號狀態已更新', 'account-permissions': '帳號權限已儲存', 'machine-settings': '機台設定已儲存', password: '密碼已更新'})[type] || '操作已送出');
  } catch (problem) {
    error.textContent = problem.message;
    if (type === 'dispatch') await refresh().catch(() => {});
  } finally { submit.disabled = false; }
});
modal.addEventListener('close', () => {
  if (modal.querySelector('.mesh-slot')) clearModelPreview();
});
modal.addEventListener('cancel', (event) => {
  if (modal.querySelector('button:disabled')) event.preventDefault();
});

async function startWorkspace() {
  await refresh();
  let readingLiveStatus = false;
  setInterval(async () => {
    if (section !== 'live' || !state.user || !liveState().machines?.length || readingLiveStatus ||
        (document.hidden && !cameraAlarm.enabled)) return;
    const username = state.user.username;
    readingLiveStatus = true;
    try {
      const { machines } = await api('/live/status', undefined, AbortSignal.timeout(6000));
      if (section === 'live' && state.user?.username === username && liveState().machines?.length) {
        state.live.machines = machines;
        updateCameraIndicators();
      }
    } catch { /* The full refresh also checks whether the session is still active. */ }
    finally { readingLiveStatus = false; }
  }, 3000);
  setInterval(async () => {
    if (!state?.user || state.user.passwordChange || modal.open || document.hidden) return;
    try {
      if (section === 'live') {
        const oldLive = liveConfiguration();
        state = await api('/state');
        if (!state.user || state.user.passwordChange || oldLive !== liveConfiguration()) render();
        else updateCameraIndicators();
      } else if (section === 'preview') {
        const current = await api('/state');
        if (!current.user || current.user.username !== state.user.username || current.user.passwordChange) {
          state = current;
          render();
        }
      } else if (!root.querySelector('input:focus, select:focus, textarea:focus')) await refresh();
    } catch { /* Keep the current view if the server is temporarily unavailable. */ }
  }, 15000);
}

try {
  const response = await fetch(new URL('mode.json', base), { cache: 'no-store' });
  if (!response.ok) throw Error('暫時無法讀取工作台設定');
  const { hosted } = await response.json();
  if (hosted) renderHostedEntry();
  else await startWorkspace();

} catch (error) {
  root.innerHTML = '<main><p role="alert">' + escape(error.message) + '</p><button class="btn" type="button" data-action="reload">重新載入</button></main>';
}
