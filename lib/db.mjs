import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PRESETS, now, err, hash, MODULES } from './core.mjs';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS stores(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records(kind TEXT NOT NULL,store_id TEXT NOT NULL REFERENCES stores(id),id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(kind,store_id,id));
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS records_scope ON records(store_id,kind);
    CREATE TABLE IF NOT EXISTS roles(scope TEXT NOT NULL,key TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(scope,key));`);

  const q = sql => db.prepare(sql);
  const parse = r => r ? JSON.parse(r.data) : null;
  const d = {
    db,
    stores: () => q('SELECT data FROM stores ORDER BY id').all().map(parse),
    store: id => parse(q('SELECT data FROM stores WHERE id=?').get(id)),
    saveStore: s => q('INSERT INTO stores VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(s.id, JSON.stringify(s)),
    users: () => q('SELECT data FROM users').all().map(parse),
    user: id => parse(q('SELECT data FROM users WHERE id=?').get(id)),
    byEmail: email => parse(q('SELECT data FROM users WHERE email=?').get(email)),
    saveUser: u => q('INSERT INTO users VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email,data=excluded.data').run(u.id, u.email, JSON.stringify(u)),
    endSessions: (userId, keep = '') => q('DELETE FROM sessions WHERE user_id=? AND token<>?').run(userId, keep),
    get: (kind, sid, id) => parse(q('SELECT data FROM records WHERE kind=? AND store_id=? AND id=?').get(kind, sid, id)),
    // ponytail: loads every row of a kind and filters in JS; move to indexed columns when a store passes ~50k sales.
    list: (kind, sid) => q('SELECT data FROM records WHERE kind=? AND store_id=? ORDER BY rowid DESC').all(kind, sid).map(parse),
    put: (kind, sid, r) => (q('INSERT INTO records VALUES(?,?,?,?) ON CONFLICT(kind,store_id,id) DO UPDATE SET data=excluded.data').run(kind, sid, r.id, JSON.stringify(r)), r),
    find(kind, sid, id) { return d.get(kind, sid, id) ?? err(404, 'Record not found'); },
    roles: sid => q('SELECT data FROM roles WHERE scope=? OR scope=?').all('*', sid).map(parse),
    saveRole: r => q('INSERT INTO roles VALUES(?,?,?) ON CONFLICT(scope,key) DO UPDATE SET data=excluded.data').run(r.scope, r.key, JSON.stringify(r)),
    tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const out = fn(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } },

    // Each entry hashes the previous one, so edits and mid-chain deletions are detectable.
    // ponytail: removing the newest rows is not detectable without anchoring the head hash elsewhere.
    audit(s, u, type, target, details) {
      const prev = parse(q("SELECT data FROM records WHERE kind='audit' AND store_id=? ORDER BY rowid DESC LIMIT 1").get(s.id));
      const entry = JSON.parse(JSON.stringify({ id: randomUUID(), at: now(), actor: u.name, actor_id: u.id, type, target, details, prev: prev?.hash ?? '' }));
      d.put('audit', s.id, { ...entry, hash: hash(JSON.stringify(entry)) });
    },
    verifyAudit(sid) {
      let prev = '', checked = 0;
      for (const { hash: h, ...entry } of d.list('audit', sid).reverse()) {
        if (!h && !checked) continue; // entries written before chaining existed
        if (entry.prev !== prev || hash(JSON.stringify(entry)) !== h) return { ok: false, checked, broken_at: entry.id };
        prev = h; checked++;
      }
      return { ok: true, checked };
    },
    // Every stock change goes through here so the movement ledger is complete.
    moveStock(sid, product, delta, reason, ref) {
      const next = { ...product, stock_qty: product.stock_qty + delta };
      if (next.stock_qty < 0) err(409, 'Unavailable stock: ' + product.name);
      d.put('products', sid, next);
      if (delta) d.put('movements', sid, { id: randomUUID(), at: now(), product_id: product.id, delta, balance: next.stock_qty, reason, ref });
      return next;
    },
  };

  // System role templates follow the code; custom roles are never touched.
  for (const [k, permissions] of Object.entries(PRESETS)) d.saveRole({ scope: '*', key: k, label: k.replaceAll('_', ' '), permissions, system: true });
  if (db.prepare('PRAGMA user_version').get().user_version < 1) {
    d.tx(() => {
      for (const u of d.users()) if (['store_manager','supervisor'].includes(u.role)) d.saveUser({ ...u, permissions: [...new Set([...u.permissions, 'pos.discount', 'pos.return'])] });
      db.exec('PRAGMA user_version=1');
    });
  }
  return d;
}

export function permit(u, s, p) {
  if (!u.admin && !u.permissions.includes(p)) err(403, 'Permission denied: ' + p);
  const m = p.split('.')[0];
  if (MODULES.includes(m) && !s.modules.includes(m)) err(403, 'Module disabled');
}
export const allowed = (u, s, ...ps) => ps.some(p => { try { permit(u, s, p); return true; } catch { return false; } });
