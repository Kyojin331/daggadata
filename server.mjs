import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRESETS, err, password, cleanUser, localDay } from './lib/core.mjs';
import { openDb } from './lib/db.mjs';
import { createAuth } from './lib/auth.mjs';
import * as admin from './lib/admin.mjs';
import * as inventory from './lib/inventory.mjs';
import * as members from './lib/members.mjs';
import * as payments from './lib/payments.mjs';
import * as sales from './lib/sales.mjs';
import * as shifts from './lib/shifts.mjs';

const root = dirname(fileURLToPath(import.meta.url));

export function createApp({ path = ':memory:', adminEmail, adminPassword, demo = false, simulator = demo, loginsPerMinute } = {}) {
  const d = openDb(path), auth = createAuth(d, { loginsPerMinute });
  const modules = [admin, inventory, members, payments, sales, shifts];
  const GET = Object.assign({}, ...modules.map(m => m.get));
  const POST = Object.assign({}, ...modules.map(m => m.post), payments.createPayments({ simulator }));

  if (!d.users().some(u => u.admin)) {
    if (!adminEmail || !adminPassword || adminPassword.length < 12) throw Error('Set DAGADATA_ADMIN_EMAIL and a password of at least 12 characters, or run --demo.');
    d.saveUser({ id: randomUUID(), email: adminEmail.toLowerCase(), name: 'Platform owner', admin: true, status: 'active', password_hash: password(adminPassword) });
  }
  if (demo && !d.stores().length) {
    const s = admin.buildStore({ name: 'Demo Store', code: 'DEMO', status: 'active' });
    d.saveStore(s);
    for (const [name, price, stock] of [['Sample item A', 12900, 24], ['Sample item B', 8500, 10], ['Sample item C', 4500, 5], ['Sample accessory', 5900, 20]])
      d.put('products', s.id, { id: randomUUID(), name, category: 'other', strain_type: 'none', price, cost: 0, stock_qty: stock, low_stock_at: 5, active: true, description: 'Synthetic test inventory' });
    d.saveUser({ id: randomUUID(), email: 'cashier@example.test', name: 'Demo cashier', admin: false, store_id: s.id, role: 'cashier', permissions: PRESETS.cashier, status: 'active', password_hash: password('DemoCashier!2026') });
  }

  // Platform owner's cross-store view.
  function overview() {
    return d.stores().map(s => {
      const today = localDay(s), of = kind => d.list(kind, s.id).filter(x => localDay(s, x.created_at) === today);
      const t = shifts.summarise(of('sales'), of('returns'));
      return { store_id: s.id, name: s.name, status: s.status, currency: s.currency, monthly_fee: s.monthly_fee, today_net: t.net, today_transactions: t.transactions };
    });
  }

  function route(req, url, b, res) {
    const path = url.pathname, method = req.method;
    if (method !== 'GET' && method !== 'POST') err(405, 'Method not allowed');
    if (path === '/api/login' && method === 'POST') return auth.login(req, b, res);
    const u = auth.require(req);
    if (path === '/api/me' && method === 'GET') return { user: cleanUser(u), stores: d.stores().filter(s => u.admin || u.store_id === s.id), simulator };
    const account = path.match(/^\/api\/(logout|password|mfa\/(?:setup|enable|disable))$/);
    if (account && method === 'POST') return auth.account(account[1], req, u, b, res);
    if (path === '/api/overview' && method === 'GET') { if (!u.admin) err(403, 'Platform owner only'); return overview(); }
    if (path === '/api/stores' && method === 'POST') {
      if (!u.admin) err(403, 'Platform owner only');
      return d.tx(() => { const s = admin.buildStore(b); d.saveStore(s); d.audit(s, u, 'admin_action', s.id, 'Store created'); return s; });
    }
    const match = path.match(/^\/api\/stores\/([^/]+)\/([a-z-]+)(?:\/([^/]+))?(?:\/([a-z-]+))?$/);
    if (!match) err(404, 'Unknown endpoint');
    const [, sid, action, id, sub] = match, table = method === 'GET' ? GET : POST;
    const s = d.store(sid);
    if (!s || (!u.admin && u.store_id !== s.id)) err(404, 'Store not found');
    if (s.status === 'suspended' && !u.admin) err(403, 'Store suspended');
    if (!Object.hasOwn(table, action) || (sub && !(action === 'card-payments' && sub === 'reverse'))) err(404, 'Unknown endpoint');
    // One transaction per request, so a failed rule leaves no partial writes.
    return d.tx(() => table[action]({ d, u, s, id, sub, b, query: url.searchParams }));
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/api/')) {
        const assets = { '/': ['index.html','text/html'], '/app.js': ['app.js','text/javascript'], '/style.css': ['style.css','text/css'] };
        const f = Object.hasOwn(assets, url.pathname) ? assets[url.pathname] : err(404, 'Not found');
        res.setHeader('Content-Type', f[1]);
        return res.end(readFileSync(resolve(root, 'public', f[0])));
      }
      res.setHeader('Cache-Control', 'no-store');
      let b = {};
      if (req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) err(415, 'JSON required');
        if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) err(403, 'Cross-origin requests blocked');
        let raw = '';
        for await (const chunk of req) { raw += chunk; if (raw.length > 1e6) err(413, 'Request too large'); }
        try { b = JSON.parse(raw || '{}'); } catch { err(400, 'Invalid JSON'); }
        if (!b || typeof b !== 'object' || Array.isArray(b)) err(400, 'Invalid request');
      }
      const out = route(req, url, b, res);
      if (out?.csv !== undefined) {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${out.name}"`);
        return res.end(out.csv);
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(out));
    } catch (e) {
      res.statusCode = e.status || 500;
      if (!e.status) console.error(e);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: e.status ? e.message : 'Internal error' }));
    }
  });
  return { server, db: d.db };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = process.env.DAGADATA_DB ?? 'data/dagadata.sqlite';
  if (process.argv[2] === '--backup') {
    const target = process.argv[3];
    if (!target) throw Error('Usage: npm run backup -- <new-file.sqlite>');
    openDb(path).db.prepare('VACUUM INTO ?').run(target); // consistent copy; refuses to overwrite
    console.log('Backup written to ' + target);
  } else {
    const demo = process.argv.includes('--demo');
    const { server } = createApp({ path, adminEmail: demo ? 'owner@example.test' : process.env.DAGADATA_ADMIN_EMAIL, adminPassword: demo ? 'DemoOwner!2026' : process.env.DAGADATA_ADMIN_PASSWORD, demo });
    server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1', () => console.log('DagaData listening on port ' + server.address().port));
  }
}
