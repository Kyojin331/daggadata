import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { err, required, hash, verify, password, newPassword, cleanUser } from './core.mjs';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32 = buf => [...buf].map(b => b.toString(2).padStart(8, '0')).join('').match(/.{1,5}/g).map(c => B32[parseInt(c.padEnd(5, '0'), 2)]).join('');
const unbase32 = s => Buffer.from([...s].map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join('').match(/.{8}/g).map(b => parseInt(b, 2)));
// RFC 6238 (SHA-1, 6 digits, 30 s).
export function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', unbase32(secret)).update(msg).digest();
  return String((h.readUInt32BE(h.at(-1) & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// Returns the matched time step, refusing replays of a step already used.
function matchCode(secret, code, after = 0) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return 0;
  const step = Math.floor(Date.now() / 30000);
  return [step - 1, step, step + 1].find(t => t > after && timingSafeEqual(Buffer.from(totp(secret, t)), Buffer.from(code))) ?? 0;
}

export function createAuth(d, { loginsPerMinute = 10 } = {}) {
  const cookie = 'dagadata_session', rates = new Map();
  const dummy = password(randomBytes(16).toString('hex'));
  const token = req => req.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith(cookie + '='))?.slice(cookie.length + 1) || '';
  const setCookie = (res, value, age) => res.setHeader('Set-Cookie', `${cookie}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}` + (process.env.DAGADATA_SECURE_COOKIE === '1' ? '; Secure' : ''));

  function require(req) {
    const row = d.db.prepare('SELECT user_id FROM sessions WHERE token=? AND expires>?').get(hash(token(req)), Date.now());
    const u = row && d.user(row.user_id);
    if (!u || u.status !== 'active') err(401, 'Sign in required');
    return u;
  }
  function login(req, b, res) {
    const ip = req.socket.remoteAddress, rate = rates.get(ip) || { n: 0, until: 0 };
    if (rate.until < Date.now()) { rate.n = 0; rate.until = Date.now() + 60000; }
    if (++rate.n > loginsPerMinute) err(429, 'Try again in a minute');
    rates.set(ip, rate);
    const u = d.byEmail(required(b.email, 'email').toLowerCase());
    const ok = verify(b.password, u?.password_hash ?? dummy);
    if (!u || u.status !== 'active' || (u.locked_until ?? 0) > Date.now()) err(401, 'Invalid credentials');
    const fail = message => {
      const failed = (u.failed ?? 0) + 1;
      d.saveUser({ ...u, failed: failed % 5, locked_until: failed >= 5 ? Date.now() + 15 * 60000 : 0 });
      err(401, message);
    };
    if (!ok) fail('Invalid credentials');
    let step = u.mfa_step ?? 0;
    if (u.mfa_secret) {
      if (!b.code) err(401, 'Authentication code required');
      step = matchCode(u.mfa_secret, b.code, step) || fail('Invalid authentication code');
    }
    d.saveUser({ ...u, failed: 0, locked_until: 0, mfa_step: step });
    d.db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    const t = randomBytes(32).toString('hex');
    d.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(t), u.id, Date.now() + 8 * 3600000);
    setCookie(res, t, 28800);
    return cleanUser(u);
  }
  // Signed-in account actions. A wrong current password never signs anyone out.
  function account(action, req, u, b, res) {
    const current = () => { if (!verify(b.password, u.password_hash)) err(400, 'Current password is incorrect'); };
    if (action === 'logout') { d.db.prepare('DELETE FROM sessions WHERE token=?').run(hash(token(req))); setCookie(res, '', 0); return { ok: true }; }
    if (action === 'password') { current(); d.saveUser({ ...u, password_hash: newPassword(b.new_password) }); d.endSessions(u.id, hash(token(req))); return { ok: true }; }
    if (action === 'mfa/setup') {
      current(); if (u.mfa_secret) err(409, 'MFA already enabled');
      const secret = base32(randomBytes(20));
      d.saveUser({ ...u, mfa_pending: secret });
      return { secret, uri: `otpauth://totp/DagaData:${encodeURIComponent(u.email)}?secret=${secret}&issuer=DagaData` };
    }
    if (action === 'mfa/enable') {
      if (!u.mfa_pending) err(409, 'Start MFA setup first');
      const step = matchCode(u.mfa_pending, b.code) || err(400, 'Invalid authentication code');
      d.saveUser({ ...u, mfa_secret: u.mfa_pending, mfa_pending: undefined, mfa_step: step }); d.endSessions(u.id, hash(token(req))); return { ok: true };
    }
    if (action === 'mfa/disable') {
      current(); if (!u.mfa_secret || !matchCode(u.mfa_secret, b.code, u.mfa_step)) err(400, 'Invalid authentication code');
      d.saveUser({ ...u, mfa_secret: undefined, mfa_step: 0 }); return { ok: true };
    }
    err(404, 'Unknown endpoint');
  }
  return { require, login, account };
}
