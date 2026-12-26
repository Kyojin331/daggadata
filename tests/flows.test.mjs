import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.mjs';
import { totp } from '../lib/auth.mjs';

let app, base, owner, manager, cashier, store, shift;
const PW = 'TestPassword!123';
async function req(path, body, token, status = 200) {
  const r = await fetch(base + '/api/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...(token ? { Cookie: token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = r.headers.get('content-type').startsWith('text/csv') ? await r.text() : await r.json();
  assert.equal(r.status, status, path + ' ' + JSON.stringify(out));
  return Object.assign(typeof out === 'string' ? { text: out } : out, { cookie: r.headers.get('set-cookie')?.split(';')[0] });
}
const post = (path, body, token = manager, status) => req(`stores/${store.id}/${path}`, body, token, status);
const get = (path, token = manager, status) => req(`stores/${store.id}/${path}`, undefined, token, status);
const login = async (email, extra = {}, status) => (await req('login', { email, password: PW, ...extra }, null, status));
const product = extra => post('products', { name: 'P' + Math.random(), price: 1000, cost: 400, stock_qty: 50, ...extra });
const buy = (key, items, extra = {}, status) => {
  const total = items.reduce((n, [p, q]) => n + p.price * q, 0) - (extra.discount ?? 0);
  return post('checkout', { idempotency_key: key, items: items.map(([p, qty]) => ({ product_id: p.id, qty, unit_price: p.price })), cash_amount: total - (extra.card_amount ?? 0), card_amount: 0, ...extra }, extra.as ?? cashier, status);
};
const stockOf = async p => (await get('products')).find(x => x.id === p.id).stock_qty;

before(async () => {
  app = createApp({ adminEmail: 'owner@test.example', adminPassword: PW, simulator: true, loginsPerMinute: 50 });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + app.server.address().port;
  owner = (await login('owner@test.example')).cookie;
  store = await req('stores', { name: 'Flow', code: 'F', vat_rate_bp: 1500 }, owner);
  for (const [name, role] of [['manager', 'store_manager'], ['cashier', 'cashier']]) await post('staff', { name, email: name + '@test.example', role, password: PW }, owner);
  manager = (await login('manager@test.example')).cookie;
  cashier = (await login('cashier@test.example')).cookie;
  shift = await post('open-shift', { opening_float: 10000 }, cashier);
  await post('open-shift', { opening_float: 0 });
});
after(async () => { await new Promise(r => app.server.close(r)); app.db.close(); });

test('card: unknown outcome blocks a second charge; approval is single use; void leaves a refund due', async () => {
  const p = await product();
  const unknown = await post('card-payments', { idempotency_key: 'c1', amount: 1000, provider: 'simulator', scenario: 'unknown' }, cashier);
  await post('card-payments', { idempotency_key: 'c2', amount: 1000 }, cashier, 409);
  await post('card-payments/c1', { status: 'approved', reference: 'R1' }, cashier, 403);
  assert.equal(unknown.status, 'unknown');
  await post('card-payments/c1', { status: 'declined' });
  await buy('s-declined', [[p, 1]], { card_amount: 1000, payment_id: 'c1' }, 409);
  await buy('s-nopayment', [[p, 1]], { card_amount: 1000 }, 400);
  await post('card-payments', { idempotency_key: 'c3', amount: 1000, reference: 'R3' }, cashier);
  const sale = await buy('s-card', [[p, 1]], { card_amount: 1000, payment_id: 'c3' });
  await buy('s-reuse', [[p, 1]], { card_amount: 1000, payment_id: 'c3' }, 409);
  await post('card-payments', { idempotency_key: 'c4', amount: 1000, reference: 'R3' }, cashier, 409);
  await post('void/' + sale.id, { reason: 'mistake' }, cashier);
  const due = (await get('refunds')).find(r => r.sale_id === sale.id);
  assert.equal(due.status, 'outstanding');
  await post('refunds/' + due.id, { reference: 'REF1' });
  await post('refunds/' + due.id, { reference: 'REF1' }, manager, 409);
});

test('discounts, VAT, partial returns and cash movements reconcile to the cent', async () => {
  const p = await product({ price: 333 }), q = await product({ price: 100 });
  await buy('d0', [[p, 1]], { discount: 10, discount_reason: 'x' }, 403);
  const sale = await buy('d1', [[p, 3], [q, 1]], { discount: 100, discount_reason: 'promo', as: manager });
  assert.equal(sale.total, 999);
  assert.equal(sale.tax, Math.round(999 * 1500 / 11500));
  let back = 0;
  for (let n = 0; n < 3; n++) back += (await post('return/' + sale.id, { idempotency_key: 'r' + n, items: [{ product_id: p.id, qty: 1 }], reason: 'faulty', restock: true })).amount;
  back += (await post('return/' + sale.id, { idempotency_key: 'r3', items: [{ product_id: q.id, qty: 1 }], reason: 'faulty' })).amount;
  assert.equal(back, sale.total);
  assert.equal(await stockOf(p), 50);
  assert.equal(await stockOf(q), 49);
  await post('return/' + sale.id, { idempotency_key: 'r4', items: [{ product_id: p.id, qty: 1 }], reason: 'again' }, manager, 400);
  await post('void/' + sale.id, { reason: 'no' }, manager, 409);
  await post('cash-movement', { type: 'paid_in', amount: 500, reason: 'change' });
  await post('cash-movement', { type: 'drop', amount: 999999, reason: 'safe' }, manager, 409);
  const mine = (await get('shifts')).find(x => x.user_name === 'manager' && x.status === 'open');
  assert.equal((await get('z-report/' + mine.id)).expected_cash, 500);
  assert.match((await get('receipt/' + sale.id)).text, /TAX INVOICE[\s\S]*Discount/);
});

test('lots sell first-expiry-first, recalls pull stock and list buyers', async () => {
  const p = await product({ stock_qty: 0, lot_tracked: true });
  const late = (await post('receive', { product_id: p.id, qty: 5, lot_no: 'LATE', expiry: '2099-12-31' })).lot;
  const early = (await post('receive', { product_id: p.id, qty: 2, lot_no: 'EARLY', expiry: '2099-01-01' })).lot;
  await post('products/' + p.id, { stock_qty: 100 }, manager, 409);
  await post('stocktake', { counts: [{ id: p.id, expected: 7, counted: 1 }] }, manager, 409);
  const sale = await buy('l1', [[p, 3]]);
  assert.deepEqual(sale.items[0].lots.map(l => [l.lot_no, l.qty]), [['EARLY', 2], ['LATE', 1]]);
  await post('lot-recall/' + late.id, { reason: 'contamination' });
  assert.equal(await stockOf(p), 0);
  assert.equal((await get('lot-sales/' + late.id))[0].sale_id, sale.id);
  await post('void/' + sale.id, { reason: 'recall' });
  assert.equal(await stockOf(p), 2); // only the good lot becomes sellable again
  assert.equal((await get('lots')).find(l => l.id === early.id).qty, 2);
});

test('licence, age and purchase limits are enforced when switched on', async () => {
  const p = await product({ weight_mg: 1000 });
  await req(`stores/${store.id}/settings`, { require_licence: true, daily_limit_mg: 3000 }, owner);
  await buy('g1', [[p, 1]], {}, 409);
  await post('licences', { type: 'SAHPRA', number: 'TEST-1', authority: 'SAHPRA', expiry: '2099-01-01' }, owner);
  await buy('g2', [[p, 1]], {}, 409); // limited product, no member
  await post('members', { full_name: 'Young', member_code: 'Y', dob: '2020-01-01' }, manager, 409);
  const m = await post('members', { full_name: 'Adult Person', member_code: 'A1', dob: '1990-01-01', id_verified: true, consent: true });
  await buy('g3', [[p, 2]], { member_id: m.id });
  await buy('g4', [[p, 2]], { member_id: m.id }, 409);
  await buy('g5', [[p, 1]], { member_id: m.id });
  assert.equal((await get('member-recommendations/' + m.id))[0].id, p.id);
  assert.equal((await get('member-export/' + m.id)).sales.length, 2);
  await post('member-erase/' + m.id, { reason: 'request' }, cashier, 403);
  await post('member-erase/' + m.id, { reason: 'request' });
  assert.ok((await get('sales')).every(x => x.member_name !== 'Adult Person'));
  await req(`stores/${store.id}/settings`, { require_licence: false, daily_limit_mg: 0 }, owner);
});

test('reports, export, audit chain and tamper detection', async () => {
  const r = await get('report');
  assert.ok(r.transactions > 0 && r.net <= r.gross);
  await get('report', cashier, 403);
  assert.match((await get('sales-export')).text, /"Receipt"/);
  assert.ok((await req('overview', undefined, owner))[0].today_transactions > 0);
  assert.equal((await get('audit-verify')).ok, true);
  app.db.prepare("UPDATE records SET data=json_set(data,'$.actor','forged') WHERE kind='audit' AND rowid=(SELECT min(rowid) FROM records WHERE kind='audit')").run();
  assert.equal((await get('audit-verify')).ok, false);
  await post('close-shift/' + shift.id, { counted_cash: 0 }, cashier);
});

test('password change, MFA and lockout', async () => {
  await req('password', { password: 'wrong', new_password: 'AnotherPassword!1' }, cashier, 400);
  const { secret } = await req('mfa/setup', { password: PW }, cashier);
  await req('mfa/enable', { code: totp(secret, Math.floor(Date.now() / 30000) - 1) }, cashier);
  await login('cashier@test.example', {}, 401);
  await login('cashier@test.example', { code: totp(secret) });
  await login('cashier@test.example', { code: totp(secret) }, 401); // a code cannot be replayed
  for (let i = 0; i < 4; i++) await login('cashier@test.example', { password: 'nope' }, 401);
  await login('cashier@test.example', { code: totp(secret, Math.floor(Date.now() / 30000) + 1) }, 401); // locked
});
