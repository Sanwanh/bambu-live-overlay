import { spawn } from 'node:child_process';
import { constants, readFileSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { connect, createServer, isIPv4 } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { connect as connectTls } from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';
import { BackendError } from './bambuddy.mjs';

const frameUrl = 'http://127.0.0.1:8766/frame/P1S';
const cloudFrames = process.env.PRINT_DESK_CAMERA_FRAME_DIR ||
  join(homedir(), 'Library/Application Support/CodexBambuOverlay/camera-frames');
const frameInterval = 500;
const maxFrameBytes = 10 * 1024 * 1024;
const boundary = 'print-desk-frame';
const enabled = process.env.PRINT_DESK_LOCAL_CAMERA === '1';
const ffmpeg = process.env.PRINT_DESK_CAMERA_FFMPEG || '/opt/homebrew/bin/ffmpeg';
const studioConfig = process.env.BAMBU_STUDIO_CONFIG || join(homedir(), 'Library/Application Support/BambuStudio/BambuStudio.conf');
const certificate = process.env.BAMBU_MONITOR_CA || '/Applications/BambuStudio.app/Contents/Resources/cert/printer.cer';
const monitorConfig = process.env.BAMBU_MONITOR_CONFIG || resolve(process.env.PRINT_DESK_DATA || 'data', 'printers.local.json');
const rtspFrameAge = 4_000;
const studioFrameAge = 7_000;
const rtspStartupLimit = 9_000;
const rtspIdleLimit = 18_000;
const rtspRetryDelay = 4_000;
const rtspProbeInterval = 30_000;
const rtspProbeTimeout = 4_000;
const rtspPort = 322;
const jpegStart = Buffer.from([0xff, 0xd8, 0xff]);
const jpegEnd = Buffer.from([0xff, 0xd9]);
let sharedRequest;

function rtspSources() {
  if (!enabled) return new Map();
  try {
    const info = statSync(monitorConfig);
    if (!info.isFile() || (info.mode & 0o077) !== 0) return new Map();
    const { printers = {} } = JSON.parse(readFileSync(monitorConfig, 'utf8'));
    return new Map(['x1c', 'h2s', 'p2s'].flatMap((id) => {
      const { host, serial } = printers[id] || {};
      if (!isIPv4(host) || !/^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(host) ||
          typeof serial !== 'string' || !/^[A-Z0-9]{8,32}$/.test(serial)) return [];
      return [[id, { id, host, serial, lastRead: 0, frameAt: 0, retryAt: 0, nextProbeAt: 0 }]];
    }));
  } catch {
    return new Map();
  }
}

const rtsp = rtspSources();

export function relayCameraAvailable(localId) {
  return enabled && (localId === 'p1s' || rtsp.has(localId));
}

async function fetchFrame() {
  try {
    const response = await fetch(frameUrl, { redirect: 'error', signal: AbortSignal.timeout(2000) });
    const size = Number(response.headers.get('content-length'));
    if (!response.ok || response.headers.get('content-type') !== 'image/jpeg' ||
        !Number.isInteger(size) || size < 4 || size > maxFrameBytes) {
      await response.body?.cancel();
      throw new BackendError('本機相機尚未提供畫面', response.status);
    }
    const frame = Buffer.from(await response.arrayBuffer());
    if (frame.length !== size || frame[0] !== 0xff || frame[1] !== 0xd8 ||
        frame.at(-2) !== 0xff || frame.at(-1) !== 0xd9) {
      throw new BackendError('本機相機回傳的 JPEG 不完整');
    }
    return frame;
  } catch (error) {
    if (error instanceof BackendError) throw error;
    throw new BackendError('本機相機連線中斷或逾時');
  }
}

function readP1sFrame() {
  // The relay rejects stale snapshots. Share each read across viewers and OBS keeps its own HTTP feed.
  if (!sharedRequest || performance.now() >= sharedRequest.expiresAt) {
    const request = { expiresAt: Infinity };
    request.result = fetchFrame().finally(() => {
      request.expiresAt = performance.now() + frameInterval;
    });
    sharedRequest = request;
  }
  return sharedRequest.result;
}

function ffconcatValue(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function startRtsp(source) {
  const { host, serial } = source;
  let ca, code;
  try {
    const settings = JSON.parse(readFileSync(studioConfig, 'utf8'));
    code = settings.user_access_code?.[serial] || settings.access_code?.[serial];
    if (typeof code !== 'string' || !/^[A-Za-z0-9]{1,32}$/.test(code)) throw Error('invalid camera credential');
    ca = readFileSync(certificate);
  } catch {
    source.retryAt = Date.now() + rtspRetryDelay;
    return;
  }

  const startedAt = Date.now();
  let buffer = Buffer.alloc(0);
  let stopping = false;
  let child, upstream, local;

  // A single loopback connection makes FFmpeg use the verified printer TLS stream.
  const relay = createServer({ pauseOnConnect: true }, (socket) => {
    if (stopping || local) return socket.destroy();
    local = socket;
    relay.close();
    socket.on('error', stop);
    socket.once('close', stop);
    try {
      upstream = connectTls({
        host, port: rtspPort, ca, rejectUnauthorized: true,
        checkServerIdentity: (_host, peer) => peer.subject?.CN === serial ? undefined : Error('列印機憑證序號不符')
      });
      upstream.on('error', stop);
      upstream.once('close', stop);
      upstream.once('secureConnect', () => socket.pipe(upstream).pipe(socket));
    } catch {
      stop();
    }
  });
  source.worker = relay;

  function finished() {
    source.worker = null;
    source.frame = null;
    source.frameAt = 0;
    source.retryAt = Date.now() + rtspRetryDelay;
  }

  function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(watchdog);
    local?.destroy();
    upstream?.destroy();
    if (relay.listening) relay.close();
    if (!child) return finished();
    child.kill('SIGTERM');
    setTimeout(() => { if (child && source.worker === relay) child.kill('SIGKILL'); }, 1_000).unref();
  }

  const watchdog = setInterval(() => {
    const now = Date.now();
    if (now - source.lastRead >= rtspIdleLimit || now - Math.max(startedAt, source.frameAt) >= rtspStartupLimit) stop();
  }, 1_000).unref();

  function receive(chunk) {
    buffer = Buffer.concat([buffer, chunk]);
    let start = buffer.indexOf(jpegStart);
    while (start >= 0) {
      const end = buffer.indexOf(jpegEnd, start + jpegStart.length);
      if (end < 0) break;
      if (end + jpegEnd.length - start <= maxFrameBytes) {
        if (!source.frameAt) console.info(`[camera] ${source.id} LAN liveview connected`);
        source.frame = buffer.subarray(start, end + jpegEnd.length);
        source.frameAt = Date.now();
      }
      buffer = buffer.subarray(end + jpegEnd.length);
      start = buffer.indexOf(jpegStart);
    }
    if (start === -1 || buffer.length > maxFrameBytes) buffer = buffer.subarray(-2);
    else if (start > 0) buffer = buffer.subarray(start);
  }

  relay.on('error', stop);
  relay.listen(0, '127.0.0.1', () => {
    if (stopping) return relay.close();
    const url = `rtsp://bblp:${code}@127.0.0.1:${relay.address().port}/streaming/live/1`;
    // The access code travels in stdin and is absent from arguments and logs.
    const input = ['ffconcat version 1.0', `file ${ffconcatValue(url)}`, 'option rtsp_transport tcp',
      'option allowed_media_types video', 'option timeout 4500000',
      'option analyzeduration 2000000', 'option probesize 1500000', ''].join('\n');
    child = spawn(ffmpeg, ['-nostdin', '-loglevel', 'error', '-f', 'concat', '-safe', '0',
      '-protocol_whitelist', 'pipe,rtsp,tcp', '-i', 'pipe:0',
      '-an', '-sn', '-dn', '-vf', 'fps=2,scale=w=min(960\\,iw):h=-2', '-threads', '1',
      '-q:v', '5', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
    child.stdin.on('error', stop);
    child.stdout.on('error', stop);
    child.on('error', stop);
    child.once('close', () => {
      child = null;
      if (stopping) finished();
      else stop();
    });
    child.stdout.on('data', receive);
    child.stdin.end(input);
  });
}

function probeRtsp(source, now) {
  if (source.worker || now < source.nextProbeAt || now < source.retryAt) return;
  source.nextProbeAt = now + rtspProbeInterval;
  const socket = connect({ host: source.host, port: rtspPort });
  const close = () => socket.destroy();
  socket.once('error', close);
  socket.setTimeout(rtspProbeTimeout, close);
  socket.once('connect', () => {
    close();
    const connectedAt = Date.now();
    if (!source.worker && connectedAt >= source.retryAt && connectedAt - source.lastRead < rtspIdleLimit) {
      startRtsp(source);
    }
  });
}

async function readRtspFrame(source, signal) {
  if (!source.worker && source.lastRead >= source.retryAt) startRtsp(source);
  const deadline = source.lastRead + rtspStartupLimit;
  while (source.worker && Date.now() < deadline) {
    if (source.frame && Date.now() - source.frameAt < rtspFrameAge) return source.frame;
    await delay(200, undefined, { signal });
  }
  throw new BackendError('尚未收到相機畫面。請確認機台已開啟 LAN Only Liveview。');
}

async function readStudioFrame(id) {
  let file;
  try {
    file = await open(join(cloudFrames, id + '.jpg'), constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await file.stat();
    const age = Date.now() - info.mtimeMs;
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0 ||
        info.size < 4 || info.size > maxFrameBytes || age < -1000 || age >= studioFrameAge) return null;
    const frame = await file.readFile();
    return frame.length === info.size && frame.subarray(0, 3).equals(jpegStart) && frame.subarray(-2).equals(jpegEnd) ? frame : null;
  } catch {
    return null;
  } finally {
    await file?.close();
  }
}

async function readCameraFrame(id, signal) {
  if (id === 'p1s') return readP1sFrame();
  const source = rtsp.get(id);
  source.lastRead = Date.now();
  if (source.frame && source.lastRead - source.frameAt < rtspFrameAge) return source.frame;
  const studio = await readStudioFrame(id);
  signal.throwIfAborted();
  if (studio) {
    probeRtsp(source, Date.now());
    return studio;
  }
  return readRtspFrame(source, signal);
}

export async function openRelayCamera(localId, mode, signal) {
  if (!relayCameraAvailable(localId) || !['snapshot', 'stream'].includes(mode)) {
    throw new BackendError('此機台的本機相機尚未設定');
  }
  signal.throwIfAborted();
  let frame = await readCameraFrame(localId, signal);
  signal.throwIfAborted();
  if (mode === 'snapshot') {
    return new Response(frame, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } });
  }

  const cancel = new AbortController();
  const streamSignal = AbortSignal.any([signal, cancel.signal]);
  const body = new ReadableStream({
    async pull(controller) {
      for (let attempt = 0; !frame && attempt < 6; attempt++) {
        await delay(frameInterval, undefined, { signal: streamSignal });
        try {
          frame = await readCameraFrame(localId, streamSignal);
        } catch (error) {
          if (!(error instanceof BackendError)) throw error;
        }
        streamSignal.throwIfAborted();
      }
      streamSignal.throwIfAborted();
      if (!frame) {
        controller.close();
        return;
      }
      const headers = Buffer.from(`--${boundary}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
      controller.enqueue(Buffer.concat([headers, frame, Buffer.from('\r\n')]));
      frame = undefined;
    },
    cancel() {
      cancel.abort();
    }
  });
  return new Response(body, { headers: {
    'Content-Type': `multipart/x-mixed-replace; boundary=${boundary}`,
    'Cache-Control': 'no-store'
  } });
}
