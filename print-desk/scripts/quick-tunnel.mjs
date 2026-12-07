import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

if (process.platform !== 'darwin') throw Error('此指令用於 macOS。');

const label = 'org.printdesk.quick-tunnel';
const group = 'gui/' + process.getuid();
const service = group + '/' + label;
const stateDir = join(homedir(), 'Library', 'Application Support', 'PrintDesk', 'Quick Tunnel');
const currentUrl = join(stateDir, 'current-url');
const launchDir = join(homedir(), 'Library', 'LaunchAgents');
const plist = join(launchDir, label + '.plist');
const cloudflared = '/opt/homebrew/bin/cloudflared';

function launch(args, quiet = false) {
  return spawnSync('/bin/launchctl', args, { stdio: quiet ? 'ignore' : 'inherit' }).status ?? 1;
}

function xml(value) {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
}

function run() {
  process.umask(0o077);
  rmSync(currentUrl, { force: true });
  const child = spawn(cloudflared, [
    'tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:8788',
    '--metrics', '127.0.0.1:0', '--grace-period', '3s',
  ], {
    env: { HOME: stateDir, PATH: '/usr/bin:/bin' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let origin;
  let registered = false;
  function handleLine(line) {
    console.log(line);
    const match = line.match(/\|\s+(https:\/\/[a-z0-9-]+\.trycloudflare\.com)\s+\|/);
    if (match) origin = match[1];
    if (!registered && origin && line.includes('Registered tunnel connection')) {
      const temporary = currentUrl + '.tmp';
      writeFileSync(temporary, origin + '\n', { mode: 0o600 });
      renameSync(temporary, currentUrl);
      registered = true;
    }
  }
  for (const output of [child.stdout, child.stderr]) {
    createInterface({ input: output, crlfDelay: Infinity }).on('line', handleLine);
  }
  child.on('error', (error) => console.error(error.message));
  child.on('close', (code) => {
    rmSync(currentUrl, { force: true });
    process.exitCode = code ?? 1;
  });
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  process.on('SIGINT', () => child.kill('SIGINT'));
}

async function install() {
  if (!existsSync(cloudflared)) throw Error('請先安裝 Homebrew 的 cloudflared。');
  mkdirSync(launchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const log = join(stateDir, 'cloudflared.log');
  for (const path of [log, plist]) {
    closeSync(openSync(path, 'a', 0o600));
    chmodSync(path, 0o600);
  }
  const args = [process.execPath, fileURLToPath(import.meta.url), 'run'];
  const definition = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((arg) => '    <string>' + xml(arg) + '</string>').join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
  const loaded = launch(['print', service], true) === 0;
  if (loaded && readFileSync(plist, 'utf8') === definition) return;
  if (loaded && launch(['bootout', service]) !== 0) process.exit(1);
  writeFileSync(plist, definition, { mode: 0o600 });
  const bootstrap = ['bootstrap', group, plist];
  let result = launch(bootstrap, loaded);
  if (loaded && result !== 0) {
    await delay(1000);
    result = launch(bootstrap);
  }
  if (result !== 0) process.exit(result);
}

const action = process.argv[2];
if (action === 'run') run();
else if (action === 'install') await install();
else if (action === 'stop') process.exit(launch(['bootout', service]));
else if (action === 'status') {
  if (launch(['print', service], true) !== 0) throw Error('臨時 HTTPS 通道尚未啟動。');
  console.log(existsSync(currentUrl) ? readFileSync(currentUrl, 'utf8').trim() : '臨時 HTTPS 網址正在註冊。');
} else {
  console.error('node scripts/quick-tunnel.mjs install|status|stop');
  process.exitCode = 1;
}
