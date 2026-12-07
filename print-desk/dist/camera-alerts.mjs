export function cameraFault(machine) {
  return machine?.fault ?? (machine?.fault === undefined && machine?.state === 'failed' ? '機台回報列印異常' : null);
}

export function createCameraAlarm() {
  let context;
  let active = new Set();
  let scheduledUntil = 0;

  function play() {
    if (context?.state !== 'running' || scheduledUntil > context.currentTime) return;
    const start = context.currentTime;
    for (const [offset, frequency] of [[0, 784], [0.24, 988], [0.48, 784]]) {
      const tone = context.createOscillator();
      const volume = context.createGain();
      const time = start + offset;
      tone.type = 'sine';
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0, time);
      volume.gain.linearRampToValueAtTime(0.15, time + 0.025);
      volume.gain.linearRampToValueAtTime(0, time + 0.18);
      tone.connect(volume).connect(context.destination);
      tone.start(time);
      tone.stop(time + 0.19);
    }
    scheduledUntil = start + 0.67;
  }

  return {
    get enabled() { return context?.state === 'running'; },
    async enable() {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) throw Error('此瀏覽器無法播放警報音');
      context ??= new Audio();
      await context.resume();
      if (active.size) play();
    },
    disable() {
      const previous = context;
      context = undefined;
      scheduledUntil = 0;
      if (previous && previous.state !== 'closed') return previous.close();
    },
    update(machines) {
      const next = new Set();
      for (const machine of machines) {
        const fault = cameraFault(machine);
        if (fault) next.add(machine.id + ':' + fault);
      }
      if ([...next].some((key) => !active.has(key))) play();
      active = next;
    }
  };
}
