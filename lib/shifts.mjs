import { randomUUID } from 'node:crypto';
import { now, err, bounded, required, integer, positive, choice, date, localDay, csv } from './core.mjs';
import { permit, allowed } from './db.mjs';

const sum = (a, f) => a.reduce((n, x) => n + (f(x) || 0), 0);

// One calculation behind cash-up, the Z-report and period reports.
export function summarise(sales, returns, moves = []) {
  const done = sales.filter(x => x.status === 'completed'), voided = sales.filter(x => x.status === 'voided');
  const products = {}, categories = {}, days = {};
  for (const sale of done) for (const i of sale.items) {
    const p = products[i.product_id] ??= { product_id: i.product_id, name: i.name, qty: 0, revenue: 0, cost: 0 };
    p.qty += i.qty; p.revenue += i.net ?? i.line_total; p.cost += (i.unit_cost ?? 0) * i.qty;
    categories[i.category ?? 'other'] = (categories[i.category ?? 'other'] ?? 0) + (i.net ?? i.line_total);
  }
  const gross = sum(done, x => x.total), refunds = sum(returns, x => x.amount), cost = sum(Object.values(products), p => p.cost);
  return {
    transactions: done.length, gross, discounts: sum(done, x => x.discount), refunds, net: gross - refunds,
    tax: sum(done, x => x.tax) - sum(returns, x => x.tax), cost, // cost ignores returned goods
    average: done.length ? Math.round(gross / done.length) : 0, split_count: done.filter(x => x.payment_method === 'split').length,
    cash_sales: sum(done, x => x.cash_amount), card_sales: sum(done, x => x.card_amount),
    cash_refunds: sum(returns, x => x.cash_amount), card_refunds: sum(returns, x => x.card_amount),
    paid_in: sum(moves.filter(m => m.type === 'paid_in'), m => m.amount), paid_out: sum(moves.filter(m => m.type !== 'paid_in'), m => m.amount),
    void_count: voided.length, void_total: sum(voided, x => x.total),
    top_products: Object.values(products).sort((a, b) => b.revenue - a.revenue).slice(0, 10), categories,
  };
}
function shiftSummary(d, s, shift) {
  const of = kind => d.list(kind, s.id).filter(x => x.shift_id === shift.id);
  const t = summarise(of('sales'), of('returns'), of('cash_moves'));
  const unresolved = of('payments').filter(p => ['pending','unknown'].includes(p.status) || (p.status === 'approved' && !p.sale_id));
  return { ...t, shift_id: shift.id, opening_float: shift.opening_float, expected_cash: shift.opening_float + t.cash_sales - t.cash_refunds + t.paid_in - t.paid_out, unresolved_card: unresolved.length };
}
function ownedShift(d, u, s, id) {
  const shift = d.find('shifts', s.id, id);
  if (shift.user_id !== u.id && !allowed(u, s, 'cashups.manage', 'reports.view')) err(403, 'Permission denied');
  return shift;
}
function period(d, s, query) {
  const to = date(query.get('to'), 'to') || localDay(s), from = date(query.get('from'), 'from') || to;
  const within = x => { const day = localDay(s, x.created_at); return day >= from && day <= to; };
  const sales = d.list('sales', s.id).filter(within), returns = d.list('returns', s.id).filter(within);
  return { from, to, sales, returns };
}

export const get = {
  shifts: ({ d, u, s }) => {
    if (!allowed(u, s, 'cashups.operate', 'cashups.manage')) err(403, 'Permission denied');
    const all = u.admin || u.permissions.includes('cashups.manage') || u.permissions.includes('reports.view');
    return d.list('shifts', s.id).filter(x => all || x.user_id === u.id);
  },
  'z-report': ({ d, u, s, id }) => { permit(u, s, 'cashups.operate'); const shift = ownedShift(d, u, s, id); return { ...shiftSummary(d, s, shift), shift }; },
  report: ({ d, u, s, query }) => {
    permit(u, s, 'reports.view');
    const { from, to, sales, returns } = period(d, s, query), days = {};
    for (const x of sales.filter(x => x.status === 'completed')) { const day = days[localDay(s, x.created_at)] ??= { cash: 0, card: 0 }; day.cash += x.cash_amount; day.card += x.card_amount; }
    const low = d.list('products', s.id).filter(p => p.active && p.stock_qty <= p.low_stock_at).map(p => ({ id: p.id, name: p.name, stock_qty: p.stock_qty }));
    const expiring = d.list('lots', s.id).filter(l => l.status === 'active' && l.qty && l.expiry && l.expiry <= localDay(s, new Date(Date.now() + 30 * 86400000).toISOString()));
    return { from, to, ...summarise(sales, returns), days, low_stock: low, expiring_lots: expiring, outstanding_refunds: d.list('refunds', s.id).filter(r => r.status === 'outstanding').length };
  },
  'sales-export': ({ d, u, s, query }) => {
    permit(u, s, 'reports.view');
    const { from, to, sales } = period(d, s, query);
    d.audit(s, u, 'export', 'sales', { from, to });
    return { csv: csv([['Receipt','Date (UTC)','Status','Cashier','Member','Subtotal','Discount','Total','VAT','Cash','Card','Slip','Items'],
      ...sales.map(x => [x.receipt_no, x.created_at, x.status, x.cashier_name, x.member_name, (x.subtotal ?? x.total) / 100, (x.discount ?? 0) / 100, x.total / 100, (x.tax ?? 0) / 100, x.cash_amount / 100, x.card_amount / 100, x.card_reference, x.items.map(i => `${i.qty} x ${i.name}`).join('; ')])]), name: `sales-${from}-${to}.csv` };
  },
};

export const post = {
  'open-shift'({ d, u, s, b }) {
    permit(u, s, 'cashups.operate');
    if (d.list('shifts', s.id).some(x => x.user_id === u.id && x.status === 'open')) err(409, 'Shift already open');
    const shift = { id: randomUUID(), user_id: u.id, user_name: u.name, status: 'open', opening_float: integer(b.opening_float, 'float'), opened_at: now(), notes: bounded(b.notes, 'notes') };
    d.audit(s, u, 'shift_open', shift.id, { float: shift.opening_float });
    return d.put('shifts', s.id, shift);
  },
  'cash-movement'({ d, u, s, b }) {
    permit(u, s, 'cashups.operate');
    const shift = d.list('shifts', s.id).find(x => x.user_id === u.id && x.status === 'open') ?? err(409, 'Open a shift first');
    const move = { id: randomUUID(), shift_id: shift.id, type: choice(b.type, ['paid_in','paid_out','drop'], 'type'), amount: positive(b.amount, 'amount'), reason: required(b.reason, 'reason', 500), created_at: now() };
    if (move.type !== 'paid_in' && move.amount > shiftSummary(d, s, shift).expected_cash) err(409, 'More than the drawer holds');
    d.audit(s, u, 'cash_movement', move.id, move);
    return d.put('cash_moves', s.id, move);
  },
  'close-shift'({ d, u, s, id, b }) {
    permit(u, s, 'cashups.operate');
    const shift = d.find('shifts', s.id, id);
    if (shift.user_id !== u.id) permit(u, s, 'cashups.manage');
    if (shift.status !== 'open') err(409, 'Shift already closed');
    const t = shiftSummary(d, s, shift), counted = integer(b.counted_cash, 'counted cash');
    const closed = { ...shift, status: 'closed', closed_at: now(), closed_by: u.id, cash_sales: t.cash_sales, card_sales: t.card_sales, expected_cash: t.expected_cash, counted_cash: counted, variance: counted - t.expected_cash, unresolved_card: t.unresolved_card, closing_notes: bounded(b.notes, 'notes') };
    d.audit(s, u, 'shift_close', id, { variance: closed.variance, unresolved_card: t.unresolved_card });
    return d.put('shifts', s.id, closed);
  },
};
