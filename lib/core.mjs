import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export const ALL = ['pos.sell','pos.void','pos.discount','pos.return','inventory.view','inventory.manage','members.view','members.manage','cashups.operate','cashups.manage','reports.view','staff.view','staff.manage','staff.roles','audit.view','store.settings'];
export const MODULES = ['pos','inventory','members','cashups','reports'];
export const CATEGORIES = ['flower','preroll','edible','concentrate','beverage','accessory','other'];
export const PRESETS = {
  store_manager: ALL,
  supervisor: ALL.filter(p => !['staff.manage','staff.roles','store.settings'].includes(p)),
  cashier: ['pos.sell','pos.void','inventory.view','members.view','members.manage','cashups.operate'],
  budtender: ['pos.sell','inventory.view','members.view','cashups.operate'],
};
export const DEFAULT_BOUNDARY = { roles: ['cashier','budtender'], permissions: PRESETS.cashier, custom: false };

export const now = () => new Date().toISOString();
export const err = (status, message) => { throw Object.assign(new Error(message), { status }); };
export const required = (v, name, max = 200) => { if (typeof v !== 'string' || !v.trim() || v.length > max) err(400, 'Invalid ' + name); return v.trim(); };
export const bounded = (v, name, max = 2000) => { if (v == null) return ''; if (typeof v !== 'string' || v.length > max) err(400, 'Invalid ' + name); return v.trim(); };
export const integer = (v, name, max = 1e9) => { if (!Number.isSafeInteger(v) || v < 0 || v > max) err(400, 'Invalid ' + name); return v; };
export const positive = (v, name, max) => integer(v, name, max) || err(400, 'Invalid ' + name);
export const choice = (v, options, name) => { if (!options.includes(v)) err(400, 'Invalid ' + name); return v; };
export const set = (a, allowed) => { if (!Array.isArray(a) || a.some(x => !allowed.includes(x))) err(400, 'Invalid permission/module/role list'); return [...new Set(a)]; };
export const date = (v, name) => { const d = bounded(v, name, 10); if (d && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d)) err(400, 'Invalid ' + name); return d; };
export const key = v => { const k = required(v, 'idempotency key', 100); if (!/^[a-zA-Z0-9_-]+$/.test(k)) err(400, 'Invalid idempotency key'); return k; };

export const hash = s => createHash('sha256').update(s).digest('hex');
export const password = (p, salt = randomBytes(16).toString('hex')) => salt + ':' + scryptSync(p, salt, 64).toString('hex');
export function verify(p, h) {
  if (typeof p !== 'string' || p.length > 256) return false;
  const [salt, digest] = h.split(':');
  return timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(password(p, salt).split(':')[1], 'hex'));
}
export const newPassword = p => { if (typeof p !== 'string' || p.length < 12 || p.length > 256) err(400, 'Password must be 12–256 characters'); return password(p); };
export const cleanUser = ({ password_hash, mfa_secret, mfa_pending, mfa_step, failed, locked_until, ...u }) => ({ ...u, mfa_enabled: !!mfa_secret });

// The store's calendar day (South Africa is UTC+2 with no daylight saving).
export const localDay = (s, iso = now()) => new Date(Date.parse(iso) + (s.utc_offset_minutes ?? 120) * 60000).toISOString().slice(0, 10);

// Spreadsheet formula injection guard on every cell.
export const csv = rows => rows.map(r => r.map(v => '"' + String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""') + '"').join(',')).join('\n');
