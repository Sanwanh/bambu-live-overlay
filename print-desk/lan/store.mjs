import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
export { accountName } from '../dist/domain.mjs';

const derive = promisify(scrypt);
export const dataDir = resolve(process.env.PRINT_DESK_DATA || 'data');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(join(dataDir, 'print-desk.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS accounts (
    username TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','admin')),
    password TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_setup (
    id INTEGER PRIMARY KEY CHECK(id=1), token_hash TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS jobs (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL REFERENCES accounts(username),
    status TEXT NOT NULL, data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS files (
    seq INTEGER PRIMARY KEY REFERENCES jobs(seq), bytes BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT NOT NULL REFERENCES accounts(username),
    title TEXT NOT NULL, job TEXT NOT NULL, date TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    next INTEGER NOT NULL, sent INTEGER
  );
  CREATE TABLE IF NOT EXISTS live_settings (
    id INTEGER PRIMARY KEY CHECK(id=1), youtube TEXT, allow_members INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS machine_settings (
    id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, ams INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, event TEXT NOT NULL,
    target TEXT NOT NULL, date TEXT NOT NULL
  );
`);

export const now = () => new Date().toISOString();
export const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
export async function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + (await derive(password, salt, 64)).toString('hex');
}
const dummy = '0'.repeat(32) + ':' + '0'.repeat(128);
export async function passwordMatches(password, known = dummy) {
  const check = await passwordHash(password, known.split(':')[0]);
  return timingSafeEqual(Buffer.from(check), Buffer.from(known));
}
export function tx(action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
// Keep accounts created by earlier versions and the local CLI active as before.
tx(() => {
  const columns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(({ name }) => name));
  for (const [name, definition] of Object.entries({
    email: "TEXT NOT NULL DEFAULT ''", team: "TEXT NOT NULL DEFAULT ''", registration: "TEXT NOT NULL DEFAULT 'approved'",
    registered_at: 'TEXT', reviewed_by: 'TEXT', reviewed_at: 'TEXT', review_note: 'TEXT',
    password_change: 'INTEGER NOT NULL DEFAULT 0', can_submit: 'INTEGER NOT NULL DEFAULT 1 CHECK(can_submit IN (0,1))'
  })) {
    if (!columns.has(name)) db.exec('ALTER TABLE accounts ADD COLUMN ' + name + ' ' + definition);
  }
});

export function accountStatus(row) {
  if (row.registration !== 'approved') return row.registration;
  return row.active ? 'approved' : 'disabled';
}

export function needsAdminSetup() {
  return !db.prepare("SELECT 1 FROM accounts WHERE role='admin' LIMIT 1").get();
}

export function listAccounts() {
  return db.prepare("SELECT username,name,email,team,role,active,registration,registered_at,reviewed_at,reviewed_by,review_note,can_submit FROM accounts ORDER BY CASE WHEN registration='pending' THEN 0 ELSE 1 END, registered_at DESC, username").all().map((row) => ({
    username: row.username, name: row.name, email: row.email, team: row.team, role: row.role,
    status: accountStatus(row), registeredAt: row.registered_at, reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by, reviewNote: row.review_note, canSubmit: row.role === 'admin' || Boolean(row.can_submit),
    memberCanSubmit: Boolean(row.can_submit)
  }));
}

export function addRegistration(input, hash) {
  tx(() => {
    db.prepare("INSERT INTO accounts(username,name,email,team,role,password,active,registration,registered_at) VALUES(?,?,?,?,'user',?,0,'pending',?)")
      .run(input.username, input.name, input.email, input.team, hash, now());
    db.prepare("INSERT INTO notices(target,title,job,date) SELECT username,?,?,? FROM accounts WHERE role='admin' AND active=1")
      .run(input.name + ' 的帳號待審核', 'account:' + input.username, now());
    audit(input.username, 'registration-requested', input.username);
  });
}

export function machineProfiles(defaults) {
  const stored = new Map(db.prepare('SELECT id,enabled,ams FROM machine_settings').all().map((row) => [row.id, row]));
  return defaults.map((item) => {
    const row = stored.get(item.id);
    return row ? { id: row.id, enabled: Boolean(row.enabled), ams: Boolean(row.ams) } : item;
  });
}

export function saveMachineProfile(id, enabled, ams) {
  db.prepare('INSERT INTO machine_settings VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,ams=excluded.ams')
    .run(id, Number(enabled), Number(ams));
}

const idOf = (seq) => 'PD-' + String(seq).padStart(4, '0');
function decode(row) {
  return row ? { ...JSON.parse(row.data), seq: row.seq, owner: row.owner, status: row.status, id: idOf(row.seq) } : null;
}
export function getJob(id) {
  if (!/^PD-\d+$/.test(id)) return null;
  return decode(db.prepare('SELECT * FROM jobs WHERE seq=?').get(Number(id.slice(3))));
}
export function listJobs(owner) {
  const rows = owner ? db.prepare('SELECT * FROM jobs WHERE owner=? ORDER BY seq DESC').all(owner) :
    db.prepare('SELECT * FROM jobs ORDER BY seq DESC').all();
  return rows.map(decode);
}
// The caller checks the submission permission and inserts the job in the same transaction.
export function insertJob(user, values, bytes, webhookEnabled) {
  const result = db.prepare('INSERT INTO jobs(owner,status,data) VALUES(?,?,?)').run(user.username, 'pending', JSON.stringify(values));
  db.prepare('INSERT INTO files VALUES(?,?)').run(result.lastInsertRowid, bytes);
  const id = idOf(result.lastInsertRowid);
  db.prepare("INSERT INTO notices(target,title,job,date) SELECT username,?,?,? FROM accounts WHERE role='admin' AND active=1").run(values.title + ' 等待審核', id, values.created);
  if (webhookEnabled) db.prepare('INSERT INTO outbox(job,next) VALUES(?,?)').run(id, Date.now());
  audit(user.username, 'submitted', id);
  return id;
}
export function saveJob(job, changes = {}) {
  const { seq, owner, id, status, ...data } = { ...job, ...changes };
  db.prepare('UPDATE jobs SET status=?,data=? WHERE seq=?').run(status, JSON.stringify(data), seq);
}
export function notify(job, title) {
  db.prepare('INSERT INTO notices(target,title,job,date) VALUES(?,?,?,?)').run(job.owner, job.title + ' ' + title, job.id, now());
}
export function audit(actor, event, target) {
  db.prepare('INSERT INTO audit(actor,event,target,date) VALUES(?,?,?,?)').run(actor, event, target, now());
}

export function getLiveSettings() {
  const row = db.prepare('SELECT youtube,allow_members FROM live_settings WHERE id=1').get();
  return { youtube: row?.youtube ? JSON.parse(row.youtube) : null, allowMembers: Boolean(row?.allow_members) };
}

export function setLiveSettings(youtube, allowMembers) {
  db.prepare('INSERT INTO live_settings VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET youtube=excluded.youtube,allow_members=excluded.allow_members')
    .run(youtube ? JSON.stringify(youtube) : null, allowMembers ? 1 : 0);
}
