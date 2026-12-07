import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { jobFields, planFields, overlaps, shortText, statuses, printers, youtubeSource, accountFields, passwordValue, accountDecision, machineDefaults, colorLimit, verifyPlanMachine } from '../dist/domain.mjs';
import { accountName, audit, insertJob, db, getJob, listJobs, notify, now, passwordMatches, saveJob, tokenHash, tx, getLiveSettings, setLiveSettings, accountStatus, listAccounts, addRegistration, passwordHash, machineProfiles, saveMachineProfile, needsAdminSetup } from './store.mjs';
import * as farm from './bambuddy.mjs';
import { monitoring, monitoredMachines, monitoredPrinter } from './monitor.mjs';
import { openRelayCamera, relayCameraAvailable } from './local-camera.mjs';
import { createObsHandler } from './obs.mjs';
import { createObsYoutubeReader } from './obs-youtube.mjs';
import { siteClientIp, startSiteBridge } from './sites-bridge.mjs';
import { startMacAlarm } from './macos-alarm.mjs';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const integration = farm.integration || monitoring;
const defaultProfiles = machineDefaults((id) => farm.integration ? Boolean(farm.printerId(id)) :
  monitoring ? monitoredPrinter(id) : id === 'p1s');
const readMachines = () => farm.integration ? farm.machines() : monitoredMachines();
const profiles = () => machineProfiles(defaultProfiles);
const profileFor = (id) => profiles().find((item) => item.id === id);
const maxFile = 20 * 1024 * 1024;
const duration = 12 * 60 * 60;
const settings = process.env;
const monitorOnly = settings.BAMBUDDY_MONITOR_ONLY === '1';
const controlAvailable = farm.integration && !monitorOnly;
const origin = settings.PRINT_DESK_ORIGIN ? new URL(settings.PRINT_DESK_ORIGIN).origin : '';
const tunnelPort = Number(settings.PRINT_DESK_EXTERNAL_PORT || 0);
const obsPort = Number(settings.PRINT_DESK_OBS_PORT || 0);
const currentObsYoutube = createObsYoutubeReader();
const macAlarmEnabled = process.platform === 'darwin' && settings.PRINT_DESK_MAC_ALARM === '1';
const tunnelUrlFile = settings.PRINT_DESK_TUNNEL_URL_FILE ||
  join(homedir(), 'Library/Application Support/PrintDesk/Quick Tunnel/current-url');
const webhook = settings.NOTIFY_WEBHOOK_URL ? new URL(settings.NOTIFY_WEBHOOK_URL) : null;
if (webhook && webhook.protocol !== 'https:') throw Error('NOTIFY_WEBHOOK_URL 必須使用 HTTPS');
const dist = new URL('../dist/', import.meta.url);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']], ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ...['app', 'domain', 'icons', 'mesh-viewer', 'mesh-formats', 'camera-alerts', 'camera-player', 'vendor/mesh-vendor'].map((f) => ['/' + f + '.mjs', [f + '.mjs', 'text/javascript; charset=utf-8']])
]);
const routeErrors = new Map();
const known = (value, code, message) => { if (!value) throw new HttpError(code, message); };
function userInput(fn) {
  try { return fn(); } catch (error) { throw new HttpError(400, error.message); }
}
function send(res, code, data, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
}
async function requestBody(req, multipart = false) {
  const type = multipart ? /^multipart\/form-data;/i : /^application\/json\b/i;
  known(type.test(req.headers['content-type'] || ''), 415, '請以正確的格式送出');
  const allowed = multipart ? maxFile + 100 * 1024 : 16 * 1024;
  known(!(Number(req.headers['content-length']) > allowed), 413, '送件內容太大');
  let size = 0;
  const blocks = [];
  const iterator = req.iterator({ destroyOnReturn: false });
  for await (const block of iterator) {
    size += block.length;
    known(size <= allowed, 413, '送件內容太大');
    blocks.push(block);
  }
  const bytes = Buffer.concat(blocks);
  try {
    if (multipart) return await new Response(bytes, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
    const value = JSON.parse(bytes.toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* The caller receives the same response for malformed input. */ }
  throw new HttpError(400, '無法讀取送件內容');
}
const viaTunnel = (req) => req.socket.localPort === tunnelPort;
const localSetup = (req) => !viaTunnel(req) && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const expectedOrigin = (req) => viaTunnel(req) ? 'https://' + req.headers.host : origin || 'http://' + req.headers.host;
function checkOrigin(req) {
  const requestOrigin = req.headers.origin;
  known(req.headers['sec-fetch-site'] !== 'cross-site', 403, '請從工作台送出操作');
  if (requestOrigin) {
    known(requestOrigin === expectedOrigin(req), 403, '請從工作台送出操作');
  }
}
function session(req) {
  const token = /(?:^|;\s*)pd_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  return token ? tokenHash(token) : null;
}
function getUser(req) {
  const hash = session(req);
  if (!hash) return null;
  const row = db.prepare("SELECT a.username,a.name,a.role,a.password_change AS passwordChange,a.can_submit AS canSubmit FROM accounts a JOIN sessions s ON s.username=a.username WHERE token_hash=? AND expires>? AND a.active=1 AND a.registration='approved'").get(hash, Date.now());
  return row ? { ...row, canSubmit: row.role === 'admin' || Boolean(row.canSubmit) } : null;
}
function cookie(req, value, age) {
  return 'pd_session=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (expectedOrigin(req).startsWith('https:') ? '; Secure' : '');
}
function checkRate(req, purpose, max, window, message) {
  const forwarded = viaTunnel(req) && (siteClientIp(req.headers) || req.headers['cf-connecting-ip']);
  const ip = typeof forwarded === 'string' && isIP(forwarded) ? forwarded : req.socket.remoteAddress;
  const key = purpose + ':' + (ip || 'unknown');
  const now = Date.now();
  let entry = routeErrors.get(key);
  if (!entry || entry.reset <= now) entry = { count: 0, reset: now + window };
  known(entry.count < max, 429, message);
  entry.count++;
  routeErrors.set(key, entry);
  return key;
}
function createSession(req, res, username) {
  const token = randomBytes(32).toString('hex');
  tx(() => {
    const prior = session(req);
    if (prior) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(prior);
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token), username, Date.now() + duration * 1000);
  });
  send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, token, duration) });
}
async function login(req, res) {
  const key = checkRate(req, 'login', 20, 600000, '登入嘗試過多，請稍後再試');
  const body = await requestBody(req);
  const submitted = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const username = accountName(submitted) ? submitted : '';
  const password = typeof body.password === 'string' && body.password.length <= 256 ? body.password : '';
  const row = db.prepare('SELECT * FROM accounts WHERE username=?').get(username);
  const valid = await passwordMatches(password, row?.password);
  known(row && valid, 401, '帳號或密碼不正確');
  const current = db.prepare('SELECT * FROM accounts WHERE username=?').get(username);
  known(current?.password === row.password, 401, '請重新登入');
  const status = accountStatus(current);
  known(status !== 'pending', 403, '帳號送審中，管理員核准後即可登入。');
  known(status !== 'rejected', 403, '帳號申請已退回。' + (current.review_note || '請聯絡管理員。'));
  known(status === 'approved', 403, '帳號已停用，請聯絡管理員。');
  routeErrors.delete(key);
  return createSession(req, res, username);
}
async function register(req, res) {
  known(!needsAdminSetup(), 409, '工作台設定中。管理員建立後即可申請帳號。');
  checkRate(req, 'registration', 12, 3600000, '短時間申請過多，請稍後再試。');
  const body = await requestBody(req);
  const input = userInput(() => accountFields(body));
  const hash = await passwordHash(input.password);
  known(!db.prepare('SELECT 1 FROM accounts WHERE username=?').get(input.username), 409, '此帳號已被使用，請改用其他帳號');
  addRegistration(input, hash);
  return send(res, 201, { ok: true });
}
function verifySetup(code) {
  known(needsAdminSetup(), 409, '管理員已建立，請重新整理後登入。');
  const row = db.prepare('SELECT token_hash,expires FROM admin_setup WHERE id=1').get();
  known(row && row.expires > Date.now() && timingSafeEqual(Buffer.from(code), Buffer.from(row.token_hash)),
    403, '設定碼無效或已過期。請在伺服器重新執行 npm run accounts -- setup。');
}
async function setupAdmin(req, res) {
  known(localSetup(req), 403, '請在工作台主機進行首次設定。');
  const rateKey = checkRate(req, 'setup', 12, 600000, '設定嘗試過多，請稍後再試。');
  const body = await requestBody(req);
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  known(/^[A-Za-z0-9_-]{32}$/.test(code), 403, '請輸入有效的設定碼。');
  const codeHash = tokenHash(code);
  verifySetup(codeHash);
  const input = userInput(() => accountFields(body));
  const name = userInput(() => shortText(body.name, '顯示名稱', 80, false)) || input.username;
  const hash = await passwordHash(input.password);
  tx(() => {
    verifySetup(codeHash);
    known(!db.prepare('SELECT 1 FROM accounts WHERE username=?').get(input.username), 409, '此帳號已被使用，請改用其他帳號。');
    db.prepare("INSERT INTO accounts(username,name,email,role,password,registered_at) VALUES(?,?,?,'admin',?,?)")
      .run(input.username, name, input.email, hash, now());
    db.prepare('DELETE FROM admin_setup WHERE id=1').run();
    audit(input.username, 'admin-initialized', input.username);
  });
  routeErrors.delete(rateKey);
  return createSession(req, res, input.username);
}
async function changePassword(req, res, user) {
  const key = checkRate(req, 'password-' + user.username, 10, 600000, '密碼嘗試過多，請稍後再試。');
  const body = await requestBody(req);
  const password = userInput(() => passwordValue(body.password));
  const previous = typeof body.previous === 'string' && body.previous.length <= 256 ? body.previous : '';
  known(password !== previous, 400, '請使用不同的新密碼');
  const row = db.prepare('SELECT password FROM accounts WHERE username=?').get(user.username);
  const valid = await passwordMatches(previous, row?.password);
  known(row && valid, 400, '目前密碼不正確');
  const hash = await passwordHash(password);
  tx(() => {
    const change = db.prepare("UPDATE accounts SET password=?,password_change=0 WHERE username=? AND password=? AND active=1 AND registration='approved'")
      .run(hash, user.username, row.password);
    known(change.changes === 1, 409, '帳號資料已更新，請重新登入');
    db.prepare('DELETE FROM sessions WHERE username=?').run(user.username);
    audit(user.username, 'password-changed', user.username);
  });
  routeErrors.delete(key);
  return createSession(req, res, user.username);
}
async function updateAccount(username, action, input, actor) {
  const target = db.prepare('SELECT * FROM accounts WHERE username=?').get(username);
  known(target, 404, '找不到帳號');
  known(target.role === 'user', 403, '這項操作只適用於申請人帳號');
  if (action === 'reset') {
    known(accountStatus(target) === 'approved', 409, '只能重設已核准使用中的帳號');
    const temporaryPassword = randomBytes(18).toString('base64url');
    const hash = await passwordHash(temporaryPassword);
    tx(() => {
      const change = db.prepare("UPDATE accounts SET password=?,password_change=1 WHERE username=? AND role='user' AND active=1 AND registration='approved' AND password=?")
        .run(hash, username, target.password);
      known(change.changes === 1, 409, '帳號資料已更新，請重新整理');
      db.prepare('DELETE FROM sessions WHERE username=?').run(username);
      audit(actor.username, 'account-password-reset', username);
    });
    return { ok: true, temporaryPassword };
  }
  tx(() => {
    const current = db.prepare('SELECT * FROM accounts WHERE username=?').get(username);
    known(current?.role === 'user', 403, '這項操作只適用於申請人帳號');
    let status;
    try { status = accountDecision(action, accountStatus(current)); }
    catch (error) { throw new HttpError(409, error.message); }
    const note = userInput(() => shortText(input.note, '審核備註', 300, action === 'reject'));
    db.prepare('UPDATE accounts SET registration=?,active=?,reviewed_by=?,reviewed_at=?,review_note=? WHERE username=?')
      .run(status === 'disabled' ? 'approved' : status, Number(status === 'approved'), actor.username, now(), note, username);
    if (status !== 'approved') db.prepare('DELETE FROM sessions WHERE username=?').run(username);
    audit(actor.username, 'account-' + action, username);
  });
  return { ok: true };
}
function updateAccountPermissions(req, username, { role, canSubmit }) {
  known(role !== undefined || canSubmit !== undefined, 400, '請提供要儲存的權限');
  known(role === undefined || role === 'admin' || role === 'user', 400, '請選擇有效的帳號角色');
  known(canSubmit === undefined || typeof canSubmit === 'boolean', 400, '請選擇有效的上傳權限');
  return tx(() => {
    const actor = getUser(req);
    known(actor, 401, '請重新登入');
    known(actor.role === 'admin' && !actor.passwordChange, 403, '需要管理員權限');
    const target = db.prepare('SELECT role,active,registration,can_submit FROM accounts WHERE username=?').get(username);
    known(target, 404, '找不到帳號');
    known(accountStatus(target) === 'approved', 409, '只能變更已核准且使用中的帳號權限');
    const nextRole = role ?? target.role;
    const nextCanSubmit = canSubmit ?? Boolean(target.can_submit);
    known(canSubmit === undefined || nextRole === 'user', 409, '管理員一律可以上傳列印件');
    const roleChanged = nextRole !== target.role;
    const uploadChanged = nextCanSubmit !== Boolean(target.can_submit);
    if (roleChanged && target.role === 'admin') {
      const another = db.prepare("SELECT 1 FROM accounts WHERE role='admin' AND active=1 AND registration='approved' AND username<>?").get(username);
      known(another, 409, '請先保留至少一個已核准且使用中的管理員帳號');
    }
    const changed = roleChanged || uploadChanged;
    if (changed) db.prepare('UPDATE accounts SET role=?,can_submit=? WHERE username=?').run(nextRole, Number(nextCanSubmit), username);
    if (roleChanged) {
      db.prepare('DELETE FROM sessions WHERE username=?').run(username);
      audit(actor.username, nextRole === 'admin' ? 'account-promoted' : 'account-demoted', username);
    }
    if (uploadChanged) audit(actor.username, nextCanSubmit ? 'account-submission-enabled' : 'account-submission-paused', username);
    return { ok: true, changed, roleChanged, canSubmit: nextRole === 'admin' || nextCanSubmit };
  });
}
function sanitizeFilename(file, extension) {
  const filename = file?.name?.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f]/g, '');
  known(file instanceof File && filename && filename.length <= 180 && extension.test(filename) && file.size > 0 && file.size <= maxFile, 400, '請選擇支援的檔案格式，單檔不得超過 20 MB');
  return filename;
}
function slicedPlate(bytes) {
  const minOffset = Math.max(0, bytes.length - 65557);
  let end = bytes.length - 22;
  while (end >= minOffset) {
    if (bytes.readUInt32LE(end) === 0x06054b50 && end + 22 + bytes.readUInt16LE(end + 20) === bytes.length) break;
    end--;
  }
  known(end >= minOffset, 400, '切片檔必須是有效的 G-code 3MF');
  const total = bytes.readUInt16LE(end + 10);
  let cursor = bytes.readUInt32LE(end + 16);
  const last = cursor + bytes.readUInt32LE(end + 12);
  known(last <= end && total > 0 && total <= 4096 && bytes.readUInt32LE(end + 4) === 0, 400, '切片檔格式無法辨識');
  const plates = [];
  for (let n = 0; n < total; n++) {
    known(cursor + 46 <= last && bytes.readUInt32LE(cursor) === 0x02014b50, 400, '切片檔目錄損毀');
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const next = cursor + 46 + nameLength + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
    known(next <= last, 400, '切片檔目錄損毀');
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    const plate = /^Metadata\/plate_([1-9]\d*)\.gcode$/.exec(name);
    if (plate) plates.push(Number(plate[1]));
    cursor = next;
  }
  known(cursor === last && plates.length === 1 && Number.isSafeInteger(plates[0]), 400, '請從切片軟體匯出僅含一盤的 .gcode.3mf');
  return plates[0];
}
function matchesQueue(item, job) {
  return Number(item.printer_id) === job.remotePrinter && Number(item.library_file_id) === job.remoteFile;
}
function queueRows(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.items)) return result.items;
  return result?.id ? [result] : [];
}
async function dispatch(id, admin, input) {
  const snapshot = getJob(id);
  known(snapshot?.status === 'scheduled' && snapshot.plan, 409, '請先儲存排程');
  known(input.get('confirmed') === 'on', 400, '請確認切片與列印板');
  const file = input.get('file');
  sanitizeFilename(file, /\.gcode\.3mf$/i);
  const bytes = Buffer.from(await file.arrayBuffer());
  const plateId = slicedPlate(bytes);
  const feed = input.get('feed');
  const useAms = feed === 'ams';
  const profile = profileFor(snapshot.plan.printer);
  userInput(() => verifyPlanMachine(profile, snapshot));
  known(!useAms || profile.ams, 400, '這台機器未裝 AMS，請用外掛料盤');
  known(useAms || (feed === 'external' && snapshot.colors.length === 1), 400, '多色案件需要 AMS 槽位對應');
  const raw = String(input.get('mapping') || '');
  let amsMapping;
  if (useAms) {
    known(/^\s*\d{1,3}(\s*,\s*\d{1,3}){0,3}\s*$/.test(raw), 400, '請依序輸入 AMS 槽位，使用逗號分隔');
    amsMapping = raw.split(',').map((x) => Number(x.trim()));
    known(amsMapping.length === snapshot.colors.length && new Set(amsMapping).size === amsMapping.length && amsMapping.every((x) => x < 254), 400, 'AMS 槽位的數量須與申請顏色相同，且不可重複');
  }
  const remotePrinter = farm.printerId(snapshot.plan.printer);
  known(farm.integration && remotePrinter, 409, '這台機器尚未設定 Bambuddy ID');
  const details = await farm.detail(remotePrinter);
  known(farm.modelMatches(details.model, snapshot.plan.printer) && details.is_active !== false, 409, 'Bambuddy 機台型號或啟用狀態與排程不符');
  known(details.require_plate_clear === true, 409, '請在 Bambuddy 把該機台的 Require plate-clear confirmation 設為 On');
  const report = await farm.status(remotePrinter);
  known(report.connected && report.developer_mode !== false, 409, '機台未連線或尚未啟用 Developer Mode');
  const job = tx(() => {
    const current = getJob(id);
    known(current?.status === 'scheduled' && JSON.stringify(current.plan) === JSON.stringify(snapshot.plan), 409, '排程已更新，請重新開啟案件');
    const freshProfile = profileFor(current.plan.printer);
    userInput(() => verifyPlanMachine(freshProfile, current));
    known(!useAms || freshProfile.ams, 409, '機台送料設定已變更');
    saveJob(current, { status: 'sending', dispatchError: null, remotePrinter, remoteFile: null, queueIds: [], batchId: null });
    audit(admin.username, 'dispatch-requested', id);
    return getJob(id);
  });
  let remoteFile;
  let result;
  try {
    const file = await farm.uploadSliced(bytes, id + '-' + randomBytes(5).toString('hex') + '.gcode.3mf');
    remoteFile = file.id;
    saveJob(job, { remoteFile });
    result = await farm.addQueue({
      printer_id: remotePrinter, library_file_id: remoteFile, scheduled_time: job.plan.start,
      quantity: job.plan.plates, plate_id: plateId, manual_start: false, require_previous_success: true,
      use_ams: useAms, ams_mapping: amsMapping, clears_plate: false, gcode_injection: false
    });
    const rows = queueRows(result);
    const queueIds = rows.map((item) => item.id).filter((value) => Number.isSafeInteger(value) && value > 0);
    const batchId = result?.batch_id || rows[0]?.batch_id || null;
    if (!(queueIds.length === job.plan.plates || (queueIds.length && batchId))) throw Error('佇列回應缺少足夠的任務編號');
    tx(() => {
      saveJob(job, { status: 'queued', remoteFile, queueIds, batchId });
      notify(job, '已送入機台佇列');
      audit(admin.username, 'dispatched', id);
    });
  } catch (error) {
    const next = remoteFile ? 'verify' : 'scheduled';
    tx(() => {
      saveJob(job, { status: next, remoteFile, dispatchError: shortText(error.message, '派工錯誤', 500, false) });
      audit(admin.username, next === 'verify' ? 'dispatch-needs-verification' : 'file-upload-failed', id);
    });
    throw new HttpError(502, remoteFile ? '請關閉視窗並開啟「核對派工」，確認機台佇列後再處理。' : error.message);
  }
}
async function reconcile(id, admin, input) {
  const job = getJob(id);
  known(job?.status === 'verify' && input.confirmed === true, 409, '只有待確認派工的案件可執行此操作');
  const raw = userInput(() => shortText(input.ids, '佇列編號', 1200, false));
  known(!raw || /^\d+(\s*,\s*\d+)*$/.test(raw), 400, '佇列編號請用逗號分隔');
  const numbers = raw ? [...new Set(raw.split(',').map(Number))].sort((a, b) => a - b) : [];
  const rows = queueRows(await farm.queue()).filter((item) => matchesQueue(item, job));
  const actual = rows.map((item) => item.id).sort((a, b) => a - b);
  known(JSON.stringify(actual) === JSON.stringify(numbers), 409, '佇列編號與 Bambuddy 目前資料不同，請重新核對');
  known(numbers.length === 0 || numbers.length === job.plan.plates, 409, 'Bambuddy 只存在部分盤數。請先在 Bambuddy 處理這些任務，再核對案件。');
  tx(() => {
    known(getJob(id)?.status === 'verify', 409, '案件狀態已變更');
    saveJob(job, { status: numbers.length ? 'queued' : 'scheduled', queueIds: numbers, batchId: rows[0]?.batch_id || null, dispatchError: null });
    if (numbers.length) notify(job, '已確認機台佇列');
    audit(admin.username, 'dispatch-reconciled', id);
  });
}
async function machineCommand(admin, localId, action, input) {
  const id = farm.printerId(localId);
  known(farm.integration && id, 409, '這台機器尚未設定 Bambuddy ID');
  known(input.confirmed === true, 400, '請確認機台操作');
  const details = await farm.detail(id);
  known(farm.modelMatches(details.model, localId), 409, 'Bambuddy 機台型號與設定不符');
  const report = await farm.status(id);
  const machineState = String(report.state || '').toUpperCase();
  if (action === 'clear') {
    known(report.awaiting_plate_clear && !['RUNNING', 'PREPARE', 'SLICING', 'PAUSE'].includes(machineState), 409, '機台目前無法確認清板');
  } else {
    known(report.connected && report.developer_mode !== false, 409, '機台未連線或尚未啟用 Developer Mode');
    const valid = { pause: ['RUNNING'], resume: ['PAUSE'], stop: ['RUNNING','PREPARE','SLICING','PAUSE'] };
    known(valid[action]?.includes(machineState), 409, '機台狀態已變更，請重新整理');
  }
  audit(admin.username, 'machine-' + action + '-requested', localId);
  const answer = await farm.command(id, action);
  known(answer.success !== false, 502, 'Bambuddy 未接受機台操作');
  audit(admin.username, 'machine-' + action + '-accepted', localId);
}
function publicJob(job, admin) {
  const { owner, seq, remotePrinter, remoteFile, batchId, ...publicFields } = job;
  if (admin) publicFields.account = owner;
  else {
    delete publicFields.dispatchError;
    delete publicFields.queueIds;
  }
  return publicFields;
}
let cachedMachines = [];
let lastMachines = 0;
let work = false;
async function sync() {
  if (!integration || work) return;
  work = true;
  try {
    const jobs = farm.integration ? listJobs().filter((job) => ['queued', 'running', 'paused'].includes(job.status)) : [];
    const [machinesResult, queueResult] = await Promise.allSettled([readMachines(), jobs.length ? farm.queue() : []]);
    if (machinesResult.status === 'fulfilled') {
      cachedMachines = machinesResult.value;
      lastMachines = Date.now();
    }
    if (!jobs.length || queueResult.status !== 'fulfilled' || !Array.isArray(queueResult.value)) return;
    const items = queueResult.value;
    const itemsById = new Map(items.map((row) => [row.id, row]));
    tx(() => {
      for (const job of jobs) {
        const live = getJob(job.id);
        if (!live || live.status !== job.status) continue;
        const rows = job.batchId ? items.filter((row) => row.batch_id === job.batchId && matchesQueue(row, job)) :
          job.queueIds.map((id) => itemsById.get(id)).filter((row) => row && matchesQueue(row, job));
        if (rows.length !== job.plan.plates) continue;
        const running = rows.some((row) => row.status === 'printing');
        const allDone = rows.every((row) => row.status === 'completed');
        const unresolved = rows.some((row) => row.status === 'pending' || row.status === 'printing');
        const paused = cachedMachines.find((machine) => machine.id === job.plan.printer)?.state === 'paused';
        const next = allDone ? 'done' : running ? (paused ? 'paused' : 'running') : unresolved ? 'queued' : 'failed';
        const queueIds = rows.map((row) => row.id);
        if (next !== live.status || queueIds.length !== live.queueIds.length) {
          saveJob(live, { status: next, queueIds, completedPlates: rows.filter((row) => row.status === 'completed').length });
          if (['done', 'failed'].includes(next) && next !== live.status) notify(live, statuses[next]);
        }
      }
    });
  } finally { work = false; }
}
let notifying = false;
async function sendNotices() {
  if (!webhook || notifying) return;
  notifying = true;
  try {
    const items = db.prepare('SELECT * FROM outbox WHERE sent IS NULL AND attempts<8 AND next<=? ORDER BY id LIMIT 10').all(Date.now());
    for (const item of items) {
      try {
        const text = '列印工作台有新申請待審核（' + item.job + '）' + (origin ? '\n' + origin : '');
        const response = await fetch(webhook, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event: 'print.review_requested', job_id: item.job, content: text, allowed_mentions: { parse: [] } })
        });
        await response.body?.cancel();
        if (!response.ok) throw Error('Webhook rejected');
        db.prepare('UPDATE outbox SET sent=? WHERE id=?').run(Date.now(), item.id);
      } catch {
        db.prepare('UPDATE outbox SET attempts=attempts+1,next=? WHERE id=?').run(Date.now() + 30000 * 2 ** item.attempts, item.id);
      }
    }
  } finally { notifying = false; }
}
const bg = (fn) => fn().catch((error) => console.error('背景工作失敗：', error.name));
for (const job of listJobs().filter((j) => j.status === 'sending')) {
  saveJob(job, { status: job.remoteFile ? 'verify' : 'scheduled', dispatchError: '派工期間服務重啟，請檢查案件狀態。' });
}
setInterval(() => bg(sync), 12000).unref();
setInterval(() => bg(sendNotices), 15000).unref();
setInterval(() => {
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
  for (const [ip, data] of routeErrors) if (data.reset <= Date.now()) routeErrors.delete(ip);
}, 300000).unref();
bg(sync);


const cameraAvailable = (id) => relayCameraAvailable(id) || Boolean(farm.integration && farm.printerId(id));
async function resolveYoutube(live, canWatch) {
  const current = obsPort && canWatch ? await currentObsYoutube() : null;
  return current ?? live.youtube;
}

async function liveStatuses() {
  const machines = farm.integration ? (cachedMachines.length ? cachedMachines : await farm.machines()) : monitoredMachines();
  return machines.map(({ id, state, progress, remainingMinutes, fault, filaments }) => ({
    id, state, progress: progress ?? null, remainingMinutes: remainingMinutes ?? null,
    fault: fault === undefined && state === 'failed' ? '機台回報列印異常' : fault ?? null,
    filaments: filaments ?? null
  }));
}
async function serveCamera(req, res, localId, mode, checkSession = true) {
  const id = farm.printerId(localId);
  const relay = relayCameraAvailable(localId);
  known(relay || (farm.integration && id), 404, '此機台相機尚未設定');
  const abort = new AbortController();
  const viewer = randomBytes(12).toString('hex');
  const stop = () => abort.abort();
  res.once('close', stop);
  const permissionTimer = checkSession ? setInterval(() => {
    const user = getUser(req);
    if (!user || user.passwordChange || (user.role !== 'admin' && !getLiveSettings().allowMembers)) stop();
  }, 5000) : null;
  permissionTimer?.unref();
  let opened = false;
  try {
    if (!relay) {
      const printer = await farm.detail(id);
      known(farm.modelMatches(printer.model, localId), 409, 'Bambuddy 機台型號與設定不符');
    }
    const response = relay ? await openRelayCamera(localId, mode, abort.signal) : await farm.openCamera(id, mode, viewer, abort.signal);
    opened = true;
    const type = response.headers.get('content-type') || '';
    const valid = mode === 'stream' ? /^multipart\/x-mixed-replace;.*\bboundary=/i.test(type) : /^image\/jpeg(?:;|$)/i.test(type);
    if (!valid) await response.body.cancel();
    known(valid, 502, '相機未傳回預期的視訊格式');
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' };
    if (mode === 'snapshot' && new URL(req.url, 'http://localhost').searchParams.get('inline') !== '1') {
      headers['Content-Disposition'] = 'attachment; filename="' + localId + '-snapshot.jpg"';
    }
    res.writeHead(200, headers);
    res.flushHeaders();
    await pipeline(Readable.fromWeb(response.body), res, { signal: abort.signal });
  } catch (error) {
    if (!abort.signal.aborted && !res.headersSent) throw error;
    if (!res.writableEnded && !res.destroyed) res.destroy();
  } finally {
    clearInterval(permissionTimer);
    res.removeListener('close', stop);
    if (!relay && opened && mode === 'stream') farm.stopCamera(id, viewer).catch(() => {});
  }
}

async function handle(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const path = new URL(req.url, 'http://localhost').pathname;
  const { method } = req;
  if (method === 'GET' && path === '/mode.json') return send(res, 200, { demo: false, hosted: false });
  if (method === 'GET' && staticFiles.has(path)) {
    const [file, mime] = staticFiles.get(path);
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
    return res.end(readFileSync(fileURLToPath(new URL(file, dist))));
  }
  if (method === 'POST') checkOrigin(req);
  if (method === 'POST' && path === '/api/setup') return setupAdmin(req, res);
  if (method === 'POST' && path === '/api/login') return login(req, res);
  if (method === 'POST' && path === '/api/register') return register(req, res);
  const user = getUser(req);
  const admin = user?.role === 'admin';
  if (method === 'GET' && path === '/api/state') {
    if (!user) return send(res, 200, { user, needsSetup: localSetup(req) && needsAdminSetup() });
    if (user.passwordChange) return send(res, 200, { user });
    const configuredProfiles = profiles();
    if (admin && Date.now() - lastMachines > 12000 && !work) bg(sync);
    const machines = admin ? (cachedMachines.length ? cachedMachines : await readMachines()) : [];
    const jobs = listJobs(admin ? undefined : user.username).map((job) => publicJob(job, admin));
    const notices = db.prepare('SELECT id,title,job,date,read FROM notices WHERE target=? ORDER BY id DESC LIMIT 100').all(user.username);
    const live = getLiveSettings();
    const canWatch = admin || live.allowMembers;
    const available = canWatch ?
      printers.filter(({ id }) => cameraAvailable(id)).map(({ id }) => id) : [];
    const [liveMachines, youtube] = await Promise.all([canWatch ? liveStatuses() : [], resolveYoutube(live, canWatch)]);
    return send(res, 200, {
      user, machines, jobs, notices, integration, controlAvailable,
      live: { ...live, youtube, ...(admin ? { configuredYoutube: live.youtube } : {}), available, machines: liveMachines, transport: 'snapshot' },
      maxColors: colorLimit(configuredProfiles),
      ...(admin ? { accounts: listAccounts(), accountRoleChanges: true, accountPermissionChanges: true, profiles: configuredProfiles } : {})
    });
  }
  known(path.startsWith('/api/'), 404, '找不到頁面');
  known(user, 401, '請先登入工作台');
  if (method === 'POST' && path === '/api/account/password') return changePassword(req, res, user);
  if (method === 'POST' && path === '/api/logout') {
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(session(req));
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, '', 0) });
  }
  known(!user.passwordChange, 403, '請先更改臨時密碼');
  if (method === 'GET' && path === '/api/live/source') {
    const live = getLiveSettings();
    return send(res, 200, { youtube: await resolveYoutube(live, admin || live.allowMembers) });
  }
  if (method === 'GET' && path === '/api/live/status') {
    known(admin || getLiveSettings().allowMembers, 403, '機台資訊僅限有權限的成員觀看');
    return send(res, 200, { machines: await liveStatuses() });
  }
  const permissionRoute = /^\/api\/accounts\/([a-z0-9._-]{3,32})\/(permissions|role|submit-permission)$/.exec(path);
  if (permissionRoute && method === 'POST') {
    known(admin, 403, '需要管理員權限');
    const input = await requestBody(req);
    const [, username, action] = permissionRoute;
    const changes = action === 'role' ? { role: input.role } :
      action === 'submit-permission' ? { canSubmit: input.canSubmit } : input;
    return send(res, 200, updateAccountPermissions(req, username, changes));
  }
  const accountRoute = /^\/api\/accounts\/([a-z0-9._-]{3,32})\/(approve|reject|disable|restore|reset)$/.exec(path);
  if (accountRoute && method === 'POST') {
    known(admin, 403, '需要管理員權限');
    const input = await requestBody(req);
    known(getUser(req)?.username === user.username, 401, '請重新登入');
    const result = await updateAccount(accountRoute[1], accountRoute[2], input, user);
    return send(res, 200, result);
  }
  const machineSettingsRoute = /^\/api\/machines\/(p1s|x1c|h2s|p2s)\/settings$/.exec(path);
  if (machineSettingsRoute && method === 'POST') {
    known(admin, 403, '需要管理員權限');
    const input = await requestBody(req);
    const id = machineSettingsRoute[1];
    known(typeof input.enabled === 'boolean' && typeof input.ams === 'boolean', 400, '請提供完整機台設定');
    tx(() => {
      const prior = profileFor(id);
      const changed = prior.enabled !== input.enabled || prior.ams !== input.ams;
      known(!changed || !listJobs().some((j) => j.plan?.printer === id && j.status === 'sending'),
        409, '機台正在送出派工，請稍後調整設定');
      saveMachineProfile(id, input.enabled, input.ams);
      audit(user.username, 'machine-settings-updated', id);
    });
    return send(res, 200, { ok: true });
  }
  const cameraRoute = /^\/api\/cameras\/(p1s|x1c|h2s|p2s)\/(stream|snapshot)$/.exec(path);
  if (cameraRoute && method === 'GET') {
    known(admin || getLiveSettings().allowMembers, 403, '機台相機僅限有權限的成員觀看');
    return serveCamera(req, res, cameraRoute[1], cameraRoute[2]);
  }
  if (method === 'POST' && path === '/api/live/settings') {
    known(admin, 403, '需要管理員權限');
    const input = await requestBody(req);
    known(typeof input.youtube === 'string' && typeof input.allowMembers === 'boolean', 400, '請提供完整的直播設定');
    const youtube = userInput(() => youtubeSource(input.youtube));
    tx(() => {
      setLiveSettings(youtube, input.allowMembers);
      audit(user.username, 'live-settings-updated', 'live');
    });
    return send(res, 200, { ok: true });
  }
  if (method === 'POST' && path === '/api/notices/read') {
    db.prepare('UPDATE notices SET read=1 WHERE target=?').run(user.username);
    return send(res, 200, { ok: true });
  }
  if (method === 'POST' && path === '/api/jobs') {
    const uploadPaused = '管理員已暫停你的送件權限。';
    known(user.canSubmit, 403, uploadPaused);
    const data = await requestBody(req, true);
    const file = data.get('file');
    const filename = sanitizeFilename(file, /\.(?:3mf|stl|obj)$/i);
    known(!/\.gcode\.3mf$/i.test(filename), 400, '請上傳原始模型檔');
    const fields = userInput(() => jobFields({ ...Object.fromEntries(data), colors: JSON.parse(data.get('colors') || '[]') }));
    const bytes = Buffer.from(await file.arrayBuffer());
    const id = tx(() => {
      const current = getUser(req);
      known(current?.username === user.username, 401, '請重新登入');
      known(!current.passwordChange, 403, '請先更改臨時密碼');
      known(current.canSubmit, 403, uploadPaused);
      const limit = colorLimit(profiles());
      known(limit > 0, 409, '目前沒有機台開放接單');
      known(fields.colors.length <= limit, 400, '目前開放接單的機台只能列印單色');
      return insertJob(current, { ...fields, by: current.name, filename, created: now() }, bytes, Boolean(webhook));
    });
    bg(sendNotices);
    return send(res, 201, { id });
  }
  const jobRoute = /^\/api\/jobs\/(PD-\d+)\/(file|approve|reject|plan|dispatch|reconcile)$/.exec(path);
  if (jobRoute) {
    const [, id, action] = jobRoute;
    if (method === 'GET' && action === 'file') {
      const job = getJob(id);
      known(job && (admin || job.owner === user.username), 404, '找不到案件檔案');
      const file = db.prepare('SELECT bytes FROM files WHERE seq=?').get(job.seq);
      known(file, 404, '找不到案件檔案');
      const name = encodeURIComponent(job.filename).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16));
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': "attachment; filename*=UTF-8''" + name, 'Cache-Control': 'no-store' });
      return res.end(Buffer.from(file.bytes));
    }
    known(method === 'POST' && action !== 'file', 405, '不支援這個操作');
    known(admin, 403, '需要管理員權限');
    if (action === 'dispatch') known(controlAvailable, 409, '目前僅啟用機台監看，自動派工尚未啟用');
    const input = await requestBody(req, action === 'dispatch');
    if (action === 'dispatch') await dispatch(id, user, input);
    else if (action === 'reconcile') await reconcile(id, user, input);
    else tx(() => {
      const job = getJob(id);
      known(job, 404, '找不到案件');
      if (action === 'plan') {
        known(['approved','scheduled'].includes(job.status), 409, '請先核准案件');
        const plan = userInput(() => planFields(input, job));
        userInput(() => verifyPlanMachine(profileFor(plan.printer), job));
        known(Date.parse(plan.start) >= Date.now() - 60000, 400, '請安排尚未開始的時段');
        const clash = overlaps(listJobs(), id, plan);
        known(!clash, 409, '該時段與 ' + (clash?.title || '') + ' 重疊');
        saveJob(job, { plan, status: 'scheduled', dispatchError: null });
        notify(job, '已排程');
      } else {
        known(job.status === 'pending', 409, '案件已審核');
        const review = userInput(() => shortText(input.review, '審核備註', 500, action === 'reject'));
        const status = action === 'approve' ? 'approved' : 'rejected';
        saveJob(job, { review, status, reviewedBy: user.name, reviewedAt: now() });
        notify(job, statuses[status]);
      }
      audit(user.username, action, id);
    });
    return send(res, 200, { ok: true });
  }
  const machineRoute = /^\/api\/machines\/(p1s|x1c|h2s|p2s)\/(pause|resume|stop|clear)$/.exec(path);
  if (machineRoute && method === 'POST') {
    known(admin, 403, '需要管理員權限');
    known(controlAvailable, 409, '目前僅啟用機台監看，遠端控制尚未啟用');
    await machineCommand(user, machineRoute[1], machineRoute[2], await requestBody(req));
    lastMachines = 0;
    bg(sync);
    return send(res, 200, { ok: true });
  }
  throw new HttpError(404, '找不到頁面');
}
const makeServer = (handler) => createServer({ requestTimeout: 60000, headersTimeout: 15000 }, (req, res) => {
  handler(req, res).catch((error) => {
    if (res.headersSent) return res.destroy();
    const status = error.status || (error instanceof farm.BackendError ? 502 : 500);
    if (status === 500) console.error(error);
    if (!req.complete) {
      res.setHeader('Connection', 'close');
      req.resume();
    }
    send(res, status, { error: status === 500 ? '系統暫時無法完成作業' : error.message });
  });
});
const server = makeServer(handle);
const host = settings.PRINT_DESK_HOST || '127.0.0.1';
server.listen(Number(settings.PRINT_DESK_PORT || 8787), host, () => {
  console.log('列印工作台 http://' + host + ':' + server.address().port);
  if (needsAdminSetup()) console.log('首次設定：請在此電腦執行 npm run accounts -- setup 取得設定碼。');
});

if (tunnelPort) {
  makeServer(async (req, res) => {
    let url;
    try { url = new URL(readFileSync(tunnelUrlFile, 'utf8').trim()); } catch {
      throw new HttpError(503, '外網連線正在啟動');
    }
    known(url.protocol === 'https:' && req.headers.host === url.host, 421, '請使用工作台外網網址');
    known(req.headers['x-forwarded-proto'] === 'https', 400, '請使用 HTTPS 外網網址');
    res.setHeader('Strict-Transport-Security', 'max-age=86400');
    return handle(req, res);
  }).listen(tunnelPort, '127.0.0.1', () => startSiteBridge(tunnelUrlFile, tunnelPort));
}

if (obsPort) {
  makeServer(createObsHandler({
    port: obsPort, cameraAvailable, statuses: liveStatuses, hostAlarmEnabled: macAlarmEnabled,
    serve: (req, res, id, mode) => serveCamera(req, res, id, mode, false)
  }))
    .listen(obsPort, '127.0.0.1');
}
if (macAlarmEnabled) startMacAlarm(liveStatuses);
