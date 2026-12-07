import { spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

if (process.platform !== 'darwin') {
  console.error('此指令用於 macOS。其他系統請直接執行 npm start。');
  process.exit(1);
}

const command = process.argv[2] || '';
const obsJob = command.startsWith('obs-');
const action = obsJob ? command.slice(4) : command;
const label = obsJob ? 'com.codex.print-desk-obs' : 'org.printdesk.local';
const group = 'gui/' + process.getuid();
const service = group + '/' + label;
const base = fileURLToPath(new URL('..', import.meta.url));
const agents = join(homedir(), 'Library', 'LaunchAgents');
const plist = join(agents, label + '.plist');
const logDir = join(homedir(), 'Library', 'Logs', 'PrintDesk');

function launch(args, quiet = false) {
  return spawnSync('/bin/launchctl', args, { stdio: quiet ? 'ignore' : 'inherit' }).status;
}
function xml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
}

if (action === 'status') process.exit(launch(['print', service]) ?? 1);
if (action === 'stop') {
  const result = launch(['bootout', service]);
  if (result === 0) console.log(obsJob ? '本次登入的 OBS 自動啟動已暫停。' : '列印工作台已停止。要重新啟動可執行 npm run macos -- install。');
  process.exit(result ?? 1);
}
if (action !== 'install') {
  console.error('npm run macos -- install|status|stop|obs-install|obs-status|obs-stop');
  process.exit(1);
}
if (!existsSync(join(base, '.env'))) {
  console.error('請先建立專案的 .env，再安裝工作台服務。');
  process.exit(1);
}

mkdirSync(agents, { recursive: true });
mkdirSync(logDir, { recursive: true, mode: 0o700 });
const obsLauncher = `if /usr/bin/pgrep -x -u "$(/usr/bin/id -u)" OBS >/dev/null; then exit 0; fi
if ! /usr/bin/curl --silent --fail --max-time 2 --output /dev/null "$1"; then exit 0; fi
exec /usr/bin/open -gj -a /Applications/OBS.app --args --collection '未命名' --scene 'Print Desk | 四機總覽'`;
let argv = [process.execPath, '--env-file=.env', 'lan/server.mjs'];
let schedule = '  <key>KeepAlive</key><true/>\n  <key>ThrottleInterval</key><integer>10</integer>';
let logName = 'server';
let errorName = 'errors';
if (obsJob) {
  const settings = parseEnv(readFileSync(join(base, '.env'), 'utf8'));
  const port = Number(process.env.PRINT_DESK_OBS_PORT ?? settings.PRINT_DESK_OBS_PORT);
  if (!existsSync('/Applications/OBS.app') || !Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('請確認已安裝 OBS，並在 .env 內設定 PRINT_DESK_OBS_PORT。');
    process.exit(1);
  }
  argv = ['/bin/sh', '-c', obsLauncher, 'print-desk-obs', 'http://127.0.0.1:' + port + '/obs/all'];
  schedule = '  <key>LimitLoadToSessionType</key><string>Aqua</string>\n  <key>StartInterval</key><integer>30</integer>';
  logName = 'obs-launch';
  errorName = 'obs-launch-errors';
}
const argumentsXml = argv.map((arg) => '    <string>' + xml(arg) + '</string>').join('\n');
const definition = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>WorkingDirectory</key><string>${xml(base)}</string>
  <key>ProgramArguments</key>
  <array>
${argumentsXml}
  </array>
  <key>RunAtLoad</key><true/>
${schedule}
  <key>StandardOutPath</key><string>${xml(join(logDir, logName + '.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(logDir, errorName + '.log'))}</string>
</dict>
</plist>
`;
const loaded = launch(['print', service], true) === 0;
const unchanged = existsSync(plist) && readFileSync(plist, 'utf8') === definition;
let result;
if (loaded && unchanged) {
  result = obsJob ? 0 : launch(['kickstart', '-k', service]);
} else {
  writeFileSync(plist, definition, { mode: 0o600 });
  if (loaded && launch(['bootout', service]) !== 0) process.exit(1);
  const bootstrap = ['bootstrap', group, plist];
  result = launch(bootstrap, loaded);
  if (loaded && result !== 0) {
    // launchd can still be removing the previous job after bootout returns.
    await delay(1000);
    result = launch(bootstrap);
  }
}
if (result !== 0) process.exit(1);
console.log((obsJob ? 'OBS 自動啟動已設定。' : '列印工作台已加入目前帳號的登入啟動項目。') + '紀錄位置：' + logDir);
