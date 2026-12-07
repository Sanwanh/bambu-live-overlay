import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cameraFault } from '../dist/camera-alerts.mjs';

const exec = promisify(execFile);
const sound = '/System/Library/Sounds/Submarine.aiff';

export function playMacAlarmTone() {
  return exec('/usr/bin/afplay', ['-v', '0.35', sound], { timeout: 7000 });
}

export function createMachineAlarm(onAlarm) {
  const incidents = new Set();
  return (machines) => {
    const newIncidents = [];
    for (const machine of machines) {
      if (!machine.state || ['offline', 'unconfigured'].includes(machine.state)) continue;
      if (!cameraFault(machine)) {
        incidents.delete(machine.id);
      } else if (!incidents.has(machine.id)) {
        incidents.add(machine.id);
        newIncidents.push(machine.id);
      }
    }
    if (newIncidents.length) onAlarm(newIncidents);
  };
}

export function startMacAlarm(readMachines) {
  let pending = new Set();
  let playing = false;
  let readFailed = false;

  async function playPending() {
    if (playing) return;
    playing = true;
    try {
      while (pending.size) {
        const machines = [...pending];
        pending = new Set();
        try {
          await playMacAlarmTone();
          console.log('Mac mini 已播放機台警報（' + machines.join('、') + '）。');
        } catch {
          console.warn('Mac mini 無法播放機台警報。');
        }
      }
    } finally {
      playing = false;
    }
  }

  const observe = createMachineAlarm((machines) => {
    for (const machine of machines) pending.add(machine);
    void playPending();
  });
  async function check() {
    try {
      observe(await readMachines());
      readFailed = false;
    } catch {
      if (!readFailed) console.warn('Mac mini 機台警報暫時無法讀取狀態。');
      readFailed = true;
    } finally {
      setTimeout(check, 1000).unref();
    }
  }
  console.log('Mac mini 喇叭警報已啟用。');
  void check();
}
