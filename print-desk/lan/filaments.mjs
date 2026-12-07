const externalTray = 254;
const noTray = 255;

function numericId(value) {
  if (typeof value === 'string' && /^\d{1,5}$/.test(value)) value = Number(value);
  return Number.isInteger(value) && value >= 0 && value <= 65535 ? value : null;
}

function bitmask(value) {
  if (typeof value === 'string' && /^[0-9a-f]{1,16}$/i.test(value)) return BigInt('0x' + value);
  return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
}

const hasBit = (mask, index) => (mask & (1n << BigInt(index))) !== 0n;

function material(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return /^[a-z0-9][a-z0-9 +./_-]{0,31}$/i.test(name) ? name : null;
}

function color(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)) return null;
  if (value.length === 8 && value.endsWith('00')) return null;
  return '#' + value.slice(0, 6).toUpperCase();
}

function details(tray) {
  return { material: material(tray?.tray_type), color: color(tray?.tray_color) };
}

function amsTrays(units) {
  if (!Array.isArray(units)) return [];
  const result = new Map();
  for (const unit of units) {
    const id = numericId(unit?.id);
    const standard = id !== null && id <= 3;
    const highTemperature = id !== null && id >= 128 && id <= 135;
    if (!standard && !highTemperature) continue;
    const records = Array.isArray(unit.tray) ? unit.tray : [];
    const count = standard ? 4 : 1;
    for (let index = 0; index < count; index++) {
      const tray = records.find((record) => numericId(record?.id) === index);
      const unitBit = standard ? id : 4 + id - 128;
      const trayBit = standard ? id * 4 + index : 16 + id - 128;
      const wireId = standard ? trayBit : id;
      result.set(wireId, { wireId, unitBit, trayBit,
        slot: standard ? `${'ABCD'[id]}${index + 1}` : `HT${id - 127}`,
        ...details(tray) });
    }
  }
  return [...result.values()].sort((a, b) => a.wireId - b.wireId);
}

function extruder(report) {
  const device = report.device?.extruder;
  if (!Array.isArray(device?.info)) return undefined;
  const selectedId = Number.isInteger(device.state) ? (device.state >> 4) & 15 : 0;
  const selected = device.info.find((entry) => numericId(entry?.id) === selectedId);
  if (!selected) return null;
  const snow = numericId(selected.snow);
  const ams = snow === null ? null : snow >> 8;
  const slot = snow === null ? null : snow & 255;
  // The documented modern nozzle field encodes AMS and slot in separate bytes.
  let trayNow = null;
  if (slot === 255) trayNow = noTray;
  else if (ams === 254 || ams === 255) trayNow = externalTray;
  else if (ams !== null && ams <= 3 && slot <= 3) trayNow = ams * 4 + slot;
  else if (ams !== null && ams >= 128 && ams <= 135 && slot === 0) trayNow = ams;
  return { trayNow, loaded: Number.isInteger(selected.info) ? (selected.info & 2) !== 0 : null };
}

export function mergeFilamentTelemetry(previous, report, now) {
  // Bambu push_status msg 0 is a replacement; msg 1 retains omitted properties and replaces arrays.
  const full = report.msg === 0;
  const ams = report.ams;
  const external = Object.hasOwn(report, 'vir_slot') ? report.vir_slot : report.vt_tray;
  const nozzle = extruder(report);
  const legacyLoaded = numericId(report.hw_switch_state);
  const hasInventory = Boolean(ams && (Object.hasOwn(ams, 'ams') || Object.hasOwn(ams, 'ams_exist_bits') ||
    Object.hasOwn(ams, 'tray_exist_bits') || Object.hasOwn(ams, 'tray_reading_bits'))) || external !== undefined;
  if (!full && !hasInventory && ams?.tray_now === undefined && nozzle === undefined && legacyLoaded === null) return;
  const base = full ? {} : (previous || {});
  const unitMask = ams?.ams_exist_bits === undefined ? base.unitMask ?? null : bitmask(ams.ams_exist_bits);
  const trayMask = ams?.tray_exist_bits === undefined ? base.trayMask ?? null : bitmask(ams.tray_exist_bits);
  const reading = ams?.tray_reading_bits === undefined ? base.reading ?? 0n : bitmask(ams.tray_reading_bits) ?? 0n;
  const trays = (ams?.ams === undefined ? base.trays || [] : amsTrays(ams.ams))
    .filter((tray) => unitMask === null || hasBit(unitMask, tray.unitBit))
    .map((tray) => (trayMask !== null && !hasBit(trayMask, tray.trayBit)) || hasBit(reading, tray.trayBit)
      ? { ...tray, material: null, color: null } : tray);
  const vt = Array.isArray(external) ? external.find((slot) => [254, 255, 0xfe00, 0xff00].includes(numericId(slot?.id))) : external;
  const externalDetails = external === undefined ? base.externalDetails ?? null : vt ? details(vt) : null;
  const trayNow = ams?.tray_now === undefined ? base.trayNow ?? null : numericId(ams.tray_now);
  const legacyPresence = legacyLoaded === null ? base.legacyPresence ?? null :
    legacyLoaded === 0 || legacyLoaded === 1 ? legacyLoaded === 1 : null;
  return { unitMask, trayMask, reading, trays, externalDetails, trayNow, legacyPresence,
    nozzle: nozzle === undefined ? base.nozzle ?? null : nozzle,
    at: hasInventory ? now : base.at ?? 0 };
}

export function projectFilaments(telemetry, rawState) {
  if (!telemetry?.at) return null;
  const { trays, trayMask, externalDetails, nozzle, legacyPresence } = telemetry;
  const current = nozzle?.trayNow ?? telemetry.trayNow;
  const loaded = nozzle?.loaded ?? legacyPresence;
  const printing = rawState === 'RUNNING' || rawState === 'PAUSE';
  const rows = trayMask === null ? [] : trays.map((tray) => ({ wireId: tray.wireId, slot: tray.slot,
    material: tray.material, color: tray.color, kind: 'ams', empty: !hasBit(trayMask, tray.trayBit) }));
  // External profile metadata can outlive the physical spool. Show it when the feed is confirmed.
  if (current === externalTray && (loaded === true || (loaded === null && rawState === 'RUNNING'))) {
    rows.push({ wireId: externalTray, slot: '外掛', material: externalDetails?.material ?? null,
      color: externalDetails?.color ?? null, kind: 'external', empty: false });
  }
  if (!rows.length) return null;
  const active = printing && loaded !== false ? rows.find((tray) => tray.wireId === current && !tray.empty) : null;
  return { trays: rows.map(({ wireId, ...tray }) => tray), activeSlot: active?.slot ?? null };
}
