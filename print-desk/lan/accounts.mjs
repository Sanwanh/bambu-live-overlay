import { randomBytes } from 'node:crypto';
import { accountName, audit, db, passwordHash, tx, now, needsAdminSetup, tokenHash } from './store.mjs';

const [command, rawUser, role, name] = process.argv.slice(2);
if (command === 'setup' && !rawUser) {
  const code = randomBytes(24).toString('base64url');
  tx(() => {
    if (!needsAdminSetup()) throw Error('已建立管理員。若忘記密碼，請使用 accounts reset <帳號>。');
    db.prepare('INSERT OR REPLACE INTO admin_setup VALUES(1,?,?)').run(tokenHash(code), Date.now() + 30 * 60 * 1000);
  });
  console.log('一次性設定碼（30 分鐘內有效）：' + code);
  process.exit(0);
}
const user = rawUser?.toLowerCase();
if (!accountName(user) || !['add', 'reset', 'disable'].includes(command)) {
  console.error('npm run accounts -- setup');
  console.error('node --env-file-if-exists=.env lan/accounts.mjs add <帳號> <admin|user> <顯示名稱>');
  console.error('node --env-file-if-exists=.env lan/accounts.mjs reset|disable <帳號>');
  process.exit(1);
}
const old = db.prepare('SELECT * FROM accounts WHERE username=?').get(user);
if (command === 'add') {
  if (old || !['admin', 'user'].includes(role) || !name?.trim() || name.length > 80) throw Error('帳號重複、角色無效或缺少顯示名稱');
  const password = randomBytes(18).toString('base64url');
  db.prepare('INSERT INTO accounts(username,name,role,password,registered_at) VALUES(?,?,?,?,?)')
    .run(user, name.trim(), role, await passwordHash(password), now());
  audit('local-cli', 'account-added', user);
  console.log('帳號：' + user + '\n密碼：' + password);
} else {
  if (!old) throw Error('帳號不存在');
  if (old.registration !== 'approved') throw Error('請先在工作台完成帳號審核');
  const password = command === 'reset' ? randomBytes(18).toString('base64url') : null;
  const hash = password ? await passwordHash(password) : old.password;
  tx(() => {
    if (command === 'disable' && old.active && old.role === 'admin' && db.prepare("SELECT count(*) AS total FROM accounts WHERE role='admin' AND active=1").get().total <= 1) throw Error('請先保留至少一個啟用的管理員帳號');
    db.prepare('UPDATE accounts SET active=?,password=?,password_change=? WHERE username=?')
      .run(password ? 1 : 0, hash, password ? 1 : old.password_change, user);
    db.prepare('DELETE FROM sessions WHERE username=?').run(user);
    audit('local-cli', command === 'reset' ? 'password-reset' : 'account-disabled', user);
  });
  console.log(password ? '帳號：' + user + '\n新密碼：' + password : '已停用 ' + user);
}
