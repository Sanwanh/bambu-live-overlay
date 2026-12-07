export const printers = [
  { id: 'p1s', model: 'P1S', number: '01', volume: '256 × 256 × 256 mm' },
  { id: 'x1c', model: 'X1C', number: '02', volume: '256 × 256 × 256 mm' },
  { id: 'h2s', model: 'H2S', number: '03', volume: '340 × 320 × 340 mm' },
  { id: 'p2s', model: 'P2S', number: '04', volume: '256 × 256 × 256 mm' }
];

export const materials = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', '其他'];
export const colors = [
  ['白色', '#f3f4f7'], ['黑色', '#34343d'], ['灰色', '#9b9da8'],
  ['藍色', '#3e6edd'], ['紫色', '#7955dc'], ['綠色', '#309b76'],
  ['紅色', '#e26164'], ['黃色', '#eaba39'], ['橘色', '#ee8b45'], ['自訂', '#fff']
];
export const statuses = {
  pending: '待審核', rejected: '已退回', approved: '已核准',
  scheduled: '已排程', sending: '送出中', verify: '待確認派工', queued: '等待機台',
  running: '列印中', paused: '已暫停', done: '已完成', failed: '需處理'
};
export const machineStates = {
  idle: '可列印', running: '列印中', paused: '已暫停', clear: '待清板',
  offline: '離線', unconfigured: '待設定', failed: '需檢查'
};
export const dateFormatter = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
export const dateLabel = (date) => date ? dateFormatter.format(new Date(date)) : '—';
export function localToIso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw Error('請填寫有效的台灣時間');
  const time = Date.parse(value + ':00+08:00');
  if (!Number.isFinite(time) || new Date(time + 28800000).toISOString().slice(0, 16) !== value) throw Error('請填寫有效的台灣時間');
  return new Date(time).toISOString();
}
export function taipeiInput(date) {
  return new Date(new Date(date).getTime() + 28800000).toISOString().slice(0, 16);
}
export function shortText(value, label, limit, required = true) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (result.length > limit || (required && !result)) throw Error(label + '需填寫有效內容，最多 ' + limit + ' 字');
  return result;
}
export function integer(value, label, min, max) {
  if (value === null || value === undefined || value === '' || !['number', 'string'].includes(typeof value)) throw Error(label + '必須是 ' + min + '–' + max + ' 的整數');
  const result = Number(value);
  if (!Number.isInteger(result) || result < min || result > max) throw Error(label + '必須是 ' + min + '–' + max + ' 的整數');
  return result;
}
export function jobFields(input) {
  if (!materials.includes(input.material)) throw Error('請選擇材料');
  const chosen = Array.isArray(input.colors) ? input.colors.map((value) => shortText(value, '顏色', 24)) : [];
  if (!chosen.length || chosen.length > 4 || new Set(chosen).size !== chosen.length) throw Error('請選擇 1–4 種不同的顏色');
  return {
    title: shortText(input.title, '案件名稱', 80), material: input.material, colors: chosen,
    quantity: integer(input.quantity, '成品數量', 1, 100),
    due: input.due ? localToIso(input.due) : null,
    note: shortText(input.note, '備註', 500, false)
  };
}
export function planFields(input, job) {
  if (!printers.some(({ id }) => id === input.printer)) throw Error('請選擇機台');
  const perPlate = integer(input.perPlate, '每盤成品數', 1, job.quantity);
  if (job.quantity % perPlate !== 0) throw Error('總件數需能被每盤件數整除。請調整排版，或拆成兩筆申請。');
  const start = localToIso(input.start);
  const minutes = integer(input.minutes, '每盤列印時間', 1, 7200);
  const plates = job.quantity / perPlate;
  return {
    printer: input.printer, perPlate, plates, start, minutes,
    end: new Date(Date.parse(start) + (minutes * plates + 10 * (plates - 1)) * 60000).toISOString()
  };
}
export function overlaps(jobs, id, plan) {
  return jobs.find((job) => job.id !== id && job.plan?.printer === plan.printer &&
    ['scheduled', 'sending', 'verify', 'queued', 'running', 'paused'].includes(job.status) &&
    plan.start < job.plan.end && plan.end > job.plan.start);
}

export function youtubeSource(value) {
  const entered = shortText(value, 'YouTube 直播網址', 500, false);
  if (!entered) return null;
  let url;
  try { url = new URL(entered); } catch { throw Error('請輸入有效的 YouTube HTTPS 網址'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['www.youtube.com', 'youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) {
    throw Error('請輸入 YouTube 的 HTTPS 直播網址');
  }
  const path = url.pathname.split('/').filter(Boolean);
  let videoId = null;
  if (host === 'youtu.be' && path.length === 1) videoId = path[0];
  if (host !== 'youtu.be' && path.length === 1 && path[0] === 'watch') videoId = url.searchParams.get('v');
  if (host !== 'youtu.be' && path.length === 2 && path[0] === 'live') videoId = path[1];
  if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    return { url: 'https://www.youtube.com/watch?v=' + videoId, videoId };
  }
  if (host !== 'youtu.be' && path.at(-1) === 'live') {
    if ((path.length === 2 && /^@[A-Za-z0-9._%~-]+$/.test(path[0])) ||
        (path.length === 3 && path[0] === 'channel' && /^UC[A-Za-z0-9_-]{22}$/.test(path[1]))) {
      return { url: 'https://www.youtube.com/' + path.join('/'), videoId: null };
    }
  }
  throw Error('請貼上直播影片網址，或 YouTube 頻道的 /live 網址');
}

export const accountName = (value) => typeof value === 'string' && /^[a-z0-9._-]{3,32}$/i.test(value);
export const accountStatuses = { pending: '待審核', approved: '已核准', rejected: '已退回', disabled: '已停用' };
export function passwordValue(value) {
  if (typeof value !== 'string' || value.length < 6 || value.length > 128 || !value.trim()) throw Error('密碼須為 6–128 個字元');
  return value;
}
export function accountFields(input) {
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
  if (!accountName(username)) throw Error('帳號須為 3–32 個英數字或 . _ -');
  const email = shortText(input.email, '電子郵件', 160);
  if (!/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(email)) throw Error('請輸入有效的電子郵件');
  return { username, name: username, email, team: '', password: passwordValue(input.password) };
}
export function accountDecision(action, status) {
  const rules = { approve: ['approved', ['pending', 'rejected']], reject: ['rejected', ['pending']],
    disable: ['disabled', ['approved']], restore: ['approved', ['disabled']] };
  if (!rules[action]?.[1].includes(status)) throw Error('帳號狀態已更新，請重新整理');
  return rules[action][0];
}
export function machineDefaults(isAssigned) {
  return printers.map(({ id }) => ({ id, enabled: isAssigned(id), ams: id !== 'p1s' }));
}
export function colorLimit(profiles) {
  if (profiles.some((p) => p.enabled && p.ams)) return 4;
  return profiles.some((p) => p.enabled) ? 1 : 0;
}
export function verifyPlanMachine(profile, job) {
  if (!profile?.enabled) throw Error('這台機器目前暫停接單');
  if (!profile.ams && job.colors.length > 1) throw Error('這台機器使用外掛料盤，只能排單色案件');
}
