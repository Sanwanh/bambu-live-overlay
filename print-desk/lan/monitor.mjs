import { readFileSync, statSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { connect as connectTls } from 'node:tls';
import { MqttClient } from 'mqtt';
import { printers } from '../dist/domain.mjs';
import { mergeFilamentTelemetry, projectFilaments } from './filaments.mjs';

const studioConfig = process.env.BAMBU_STUDIO_CONFIG || join(homedir(), 'Library/Application Support/BambuStudio/BambuStudio.conf');
const certificate = process.env.BAMBU_MONITOR_CA || '/Applications/BambuStudio.app/Contents/Resources/cert/printer.cer';
const monitorConfig = process.env.BAMBU_MONITOR_CONFIG || resolve(process.env.PRINT_DESK_DATA || 'data', 'printers.local.json');
const connectionTimeout = 15_000;
const initialReportTimeout = 25_000;
const refreshAfter = 30_000;
const staleAfter = 75_000;
const offline = { state: 'offline', fault: null, filaments: null };
const activeStates = new Set(['running', 'paused']);
const statusByCode = new Map([
  ['RUNNING', 'running'], ['PREPARE', 'running'], ['SLICING', 'running'],
  ['PAUSE', 'paused'], ['IDLE', 'idle'], ['FINISH', 'idle'], ['FAILED', 'failed']
]);
const userPaused = 0x03008013;
const jobCanceled = 0x0300400c;

function privateAddress(host) {
  if (typeof host !== 'string' || !isIPv4(host)) return false;
  const [first, second] = host.split('.').map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

function loadTargets() {
  try {
    const info = statSync(monitorConfig);
    if (!info.isFile() || (info.mode & 0o077) !== 0) throw Error('設定檔須僅允許擁有者存取');
    const config = JSON.parse(readFileSync(monitorConfig, 'utf8'));
    const targets = printers.flatMap(({ id }) => {
      const target = config.printers?.[id];
      if (target === undefined) return [];
      if (!target || !privateAddress(target.host) || typeof target.serial !== 'string' || !/^[A-Z0-9]{8,32}$/.test(target.serial)) {
        throw Error('機台須有內網 IPv4 與有效序號');
      }
      return [{ id, host: target.host, serial: target.serial }];
    });
    if (new Set(targets.map(({ serial }) => serial)).size !== targets.length ||
        new Set(targets.map(({ host }) => host)).size !== targets.length) {
      throw Error('機台序號與內網位址須各自唯一');
    }
    return targets;
  } catch (error) {
    if (error.code !== 'ENOENT' || process.env.BAMBU_MONITOR_CONFIG) console.warn('無法讀取本機列印機監看設定。請核對設定檔與權限。');
    return [];
  }
}

const targets = loadTargets();
const snapshots = new Map(targets.map(({ id }) => [id, offline]));
export const monitoring = targets.length > 0;
export const monitoredPrinter = (id) => snapshots.has(id);
export function monitoredMachines() {
  const now = Date.now();
  return printers.map((item) => {
    const { filamentAt = 0, ...machine } = snapshots.get(item.id) || { state: 'unconfigured', fault: null };
    return { ...item, ...machine, filaments: now - filamentAt < staleAfter ? machine.filaments : null };
  });
}

function accessCode(serial) {
  const settings = JSON.parse(readFileSync(studioConfig, 'utf8'));
  const code = settings.user_access_code?.[serial] || settings.access_code?.[serial];
  if (typeof code !== 'string' || !code || code.length > 128) throw Error('Bambu Studio 沒有這台機器的存取碼');
  return Buffer.from(code);
}

function machineFault(state, printError) {
  if (state === 'offline' || printError === jobCanceled) return null;
  if (printError && printError !== userPaused && (printError & 0xf000) !== 0xc000) {
    const hex = printError.toString(16).toUpperCase().padStart(8, '0');
    return '錯誤代碼 ' + hex.slice(0, 4) + '_' + hex.slice(4);
  }
  return state === 'failed' ? '列印失敗' : null;
}

function mergeReport(previous, payload, now) {
  if (payload.length > 256 * 1024) return;
  let report;
  try { report = JSON.parse(payload).print; } catch { return; }
  if (!report || typeof report !== 'object') return;
  const reportedState = typeof report.gcode_state === 'string' ? report.gcode_state.toUpperCase() : undefined;
  const rawState = reportedState ?? previous.rawState;
  if (!rawState) return;
  const state = statusByCode.get(rawState) || 'offline';
  const running = activeStates.has(state);
  const progress = Number.isFinite(report.mc_percent) && report.mc_percent >= 0 && report.mc_percent <= 100 ? report.mc_percent : undefined;
  const remaining = report.mc_remaining_time;
  const minutes = typeof remaining === 'string' && /^\d+$/.test(remaining) ? Number(remaining) : remaining;
  const remainingMinutes = minutes === undefined ? undefined : Number.isSafeInteger(minutes) && minutes >= 0 ? minutes : null;
  const job = typeof report.subtask_name === 'string' ? report.subtask_name.slice(0, 256) || null : undefined;
  const previousRemaining = job === undefined || job === previous.job ? previous.remainingMinutes ?? null : null;
  const nozzle = Number.isFinite(report.nozzle_temper) ? report.nozzle_temper : undefined;
  const bed = Number.isFinite(report.bed_temper) ? report.bed_temper : undefined;
  const statusReport = report.command === undefined || report.command === 'push_status';
  const reportedError = statusReport && Number.isInteger(report.print_error) && report.print_error >= 0 && report.print_error <= 0xffffffff
    ? report.print_error : undefined;
  const updatedFilament = statusReport ? mergeFilamentTelemetry(previous.filamentTelemetry, report, now) : undefined;
  if (reportedState === undefined && [reportedError, progress, remainingMinutes, job, nozzle, bed, updatedFilament].every((value) => value === undefined)) return;
  // Sparse status packets omit unchanged fields. A return to normal operation clears an older fault.
  const recovered = rawState !== previous.rawState && (state === 'idle' || state === 'running');
  const printError = state === 'offline' ? 0 : reportedError ?? (recovered ? 0 : previous.printError ?? 0);
  const filamentTelemetry = updatedFilament ?? previous.filamentTelemetry;
  return {
    rawState, printError, filamentTelemetry, state, fault: machineFault(state, printError),
    filaments: state === 'offline' ? null : projectFilaments(filamentTelemetry, rawState),
    progress: running ? progress ?? previous.progress ?? null : null,
    remainingMinutes: running ? (remainingMinutes === undefined ? previousRemaining : remainingMinutes) : null,
    job: running ? (job === undefined ? previous.job ?? null : job) : null,
    nozzle: nozzle ?? previous.nozzle,
    bed: bed ?? previous.bed
  };
}

function watch({ id, host, serial }) {
  const topic = `device/${serial}/report`;
  const requestTopic = `device/${serial}/request`;
  let retryDelay = 2_000;
  let warned = false;

  function retry() {
    setTimeout(start, retryDelay).unref();
    retryDelay = Math.min(retryDelay * 2, 60_000);
  }

  function start() {
    let ca, password;
    try {
      ca = readFileSync(certificate);
      password = accessCode(serial);
    } catch {
      if (!warned) console.warn(`無法開始監看 ${id.toUpperCase()}。請核對 Bambu Studio 憑證與機台存取設定。`);
      warned = true;
      retry();
      return;
    }
    const client = new MqttClient(() => connectTls({
      host, port: 8883, ca, rejectUnauthorized: true,
      checkServerIdentity: (_host, peer) => peer.subject?.CN === serial ? undefined : Error('列印機憑證序號不符')
    }), {
      username: 'bblp', password, protocolVersion: 4, clean: true, manualConnect: true,
      connectTimeout: connectionTimeout, keepalive: 20, reconnectPeriod: 0, queueQoSZero: false, log: () => {}
    });
    let lastReportAt = 0;
    let lastRequestAt = 0;
    let previous = {};
    let closed = false;

    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(deadline);
      clearInterval(watchdog);
      snapshots.set(id, offline);
      if (client.stream) client.end(true);
      retry();
    }

    function requestStatus() {
      lastRequestAt = Date.now();
      // pushall asks for a full telemetry snapshot. No machine control messages are sent.
      client.publish(requestTopic, JSON.stringify({ pushing: {
        sequence_id: String(lastRequestAt), command: 'pushall', version: 1, push_target: 1
      } }), { qos: 0, retain: false }, (error) => { if (error) close(); });
    }

    const deadline = setTimeout(close, initialReportTimeout).unref();
    const watchdog = setInterval(() => {
      if (!lastReportAt) return;
      const now = Date.now();
      if (now - lastReportAt >= staleAfter) close();
      else if (now - lastRequestAt >= refreshAfter) requestStatus();
    }, 5_000).unref();

    client.on('close', close);
    client.on('error', close);
    client.on('connect', () => {
      client.subscribe(topic, { qos: 0 }, (error, granted) => {
        if (closed) return;
        if (error || granted?.[0]?.qos !== 0) close();
        else requestStatus();
      });
    });
    client.on('message', (name, payload, packet) => {
      if (closed || name !== topic || packet?.retain) return;
      const now = Date.now();
      const snapshot = mergeReport(previous, payload, now);
      if (!snapshot) return;
      previous = snapshot;
      lastReportAt = now;
      clearTimeout(deadline);
      retryDelay = 2_000;
      warned = false;
      const { rawState, printError, filamentTelemetry, ...machine } = snapshot;
      snapshots.set(id, { ...machine, filamentAt: filamentTelemetry?.at });
    });
    try { client.connect(); } catch { close(); }
  }

  start();
}

for (const target of targets) watch(target);
