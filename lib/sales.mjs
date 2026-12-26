import { randomUUID } from 'node:crypto';
import { now, err, required, integer, positive, key, hash, localDay } from './core.mjs';
import { permit, allowed } from './db.mjs';
import { sellableLot } from './inventory.mjs';
import { age } from './members.mjs';
import { refund } from './payments.mjs';

const liveShift = (d, s, u) => d.list('shifts', s.id).find(x => x.user_id === u.id && x.status === 'open');
const sum = (a, f) => a.reduce((n, x) => n + f(x), 0);
export const taxOf = (amount, bp) => Math.round(amount * bp / (10000 + bp)); // prices include VAT

// Spread an order discount over the lines; the parts always add up exactly.
function spread(lines, discount) {
  const subtotal = sum(lines, l => l.line_total);
  let seen = 0, given = 0;
  return lines.map(l => {
    seen += l.line_total;
    const upto = subtotal ? Math.round(discount * seen / subtotal) : 0, share = upto - given;
    given = upto;
    return { ...l, discount: share, net: l.line_total - share };
  });
}

function checkLimits(d, s, member, items) {
  const adding = sum(items, i => i.weight_mg * i.qty), monthly = member?.monthly_limit_mg || s.monthly_limit_mg;
  if (!adding) return;
  if (!member) { if (s.daily_limit_mg || monthly) err(409, 'A member is required for limited products'); return; }
  const today = localDay(s);
  const bought = d.list('sales', s.id).filter(x => x.member_id === member.id && x.status === 'completed')
    .map(x => ({ day: localDay(s, x.created_at), mg: sum(x.items, i => (i.weight_mg ?? 0) * (i.qty - (x.returned?.[i.product_id] ?? 0))) }));
  if (s.daily_limit_mg && sum(bought.filter(x => x.day === today), x => x.mg) + adding > s.daily_limit_mg) err(409, 'Daily purchase limit exceeded');
  if (monthly && sum(bought.filter(x => x.day.slice(0, 7) === today.slice(0, 7)), x => x.mg) + adding > monthly) err(409, 'Monthly purchase limit exceeded');
}

// First-expiry-first-out across sellable lots.
function takeLots(d, s, product, qty) {
  const lots = d.list('lots', s.id).filter(l => l.product_id === product.id && sellableLot(s, l))
    .sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.received_at.localeCompare(b.received_at));
  const used = [];
  for (const lot of lots) {
    const n = Math.min(qty, lot.qty);
    if (!n) break;
    d.put('lots', s.id, { ...lot, qty: lot.qty - n }); used.push({ lot_id: lot.id, lot_no: lot.lot_no, qty: n }); qty -= n;
  }
  if (qty) err(409, 'Insufficient unexpired stock: ' + product.name);
  return used;
}
// Puts `qty` units of a sold line back, skipping the `already` returned ones.
function restock(d, s, line, qty, already, reason, ref) {
  let sellable = qty;
  if (line.lots) {
    sellable = 0; let skip = already, left = qty;
    for (const used of line.lots) {
      const free = Math.max(0, used.qty - skip); skip = Math.max(0, skip - used.qty);
      const n = Math.min(left, free);
      if (!n) continue;
      const lot = d.find('lots', s.id, used.lot_id);
      d.put('lots', s.id, { ...lot, qty: lot.qty + n });
      if (lot.status === 'active') sellable += n; // recalled goods stay out of sellable stock
      left -= n;
    }
  }
  d.moveStock(s.id, d.find('products', s.id, line.product_id), sellable, reason, ref);
}

function visible(d, u, s) {
  if (!allowed(u, s, 'cashups.operate', 'cashups.manage', 'reports.view')) err(403, 'Permission denied');
  const all = u.admin || u.permissions.includes('cashups.manage') || u.permissions.includes('reports.view');
  return d.list('sales', s.id).filter(x => all || x.cashier_id === u.id);
}
export const get = {
  sales: ({ d, u, s, query }) => {
    const from = query.get('from'), to = query.get('to');
    return visible(d, u, s).filter(x => (!from || localDay(s, x.created_at) >= from) && (!to || localDay(s, x.created_at) <= to));
  },
  returns: ({ d, u, s }) => { if (!allowed(u, s, 'pos.return', 'reports.view')) err(403, 'Permission denied'); return d.list('returns', s.id); },
  receipt: ({ d, u, s, id }) => {
    const x = visible(d, u, s).find(v => v.id === id) ?? err(404, 'Record not found');
    const m = v => (v / 100).toFixed(2), row = (l, r) => l.slice(0, 31 - r.length).padEnd(32 - r.length) + r;
    const lines = [s.name, s.address, s.contact_phone, s.vat_number && 'VAT no: ' + s.vat_number, x.tax ? 'TAX INVOICE' : 'RECEIPT', `No: ${x.receipt_no ?? x.id.slice(-8)}`, x.created_at.slice(0, 16).replace('T', ' ') + ' UTC', x.member_name, '-'.repeat(32),
      ...x.items.map(i => row(`${i.qty} x ${i.name}`, m(i.line_total))), '-'.repeat(32),
      x.discount ? row('Discount', '-' + m(x.discount)) : '', row('TOTAL ' + (x.currency ?? s.currency), m(x.total)), x.tax ? row(`VAT incl. ${x.vat_rate_bp / 100}%`, m(x.tax)) : '',
      row('Cash', m(x.cash_amount)), row('Card', m(x.card_amount)), x.card_reference ? 'Slip: ' + x.card_reference : '', row('Change', m(x.change)), x.status === 'voided' ? '*** VOIDED ***' : ''];
    return { text: lines.filter(Boolean).join('\n') };
  },
};

export const post = {
  checkout({ d, u, s, b }) {
    permit(u, s, 'pos.sell');
    const k = key(b.idempotency_key), existing = d.get('sales', s.id, k), fingerprint = hash(JSON.stringify([b.items, b.member_id || null, b.cash_amount, b.card_amount, b.discount || 0]));
    if (existing) {
      if (existing.cashier_id !== u.id || (existing.fingerprint && existing.fingerprint !== fingerprint)) err(409, 'Sale key in use');
      return existing;
    }
    const shift = liveShift(d, s, u) ?? err(409, 'Open a shift first');
    if (s.require_licence && !d.list('licences', s.id).some(l => l.active && l.expiry >= localDay(s))) err(409, 'No current store licence on record');
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 100 || new Set(b.items.map(x => x.product_id)).size !== b.items.length) err(400, 'Invalid cart');
    const member = b.member_id ? d.find('members', s.id, b.member_id) : null;
    if (member) {
      permit(u, s, 'members.view');
      if (member.status !== 'active' || !member.id_verified) err(409, 'Member must be active and verified');
      if (member.dob && age(s, member.dob) < 18) err(409, 'Member is under 18');
    } else if (s.require_member) err(409, 'This store sells to members only');

    let lines = b.items.map(x => {
      const p = d.find('products', s.id, x.product_id), qty = positive(x.qty, 'quantity', 10000);
      if (!p.active || p.stock_qty < qty) err(409, 'Unavailable stock: ' + p.name);
      if (p.expiry && p.expiry < localDay(s)) err(409, 'Expired stock: ' + p.name);
      if (x.unit_price !== p.price) err(409, 'Price changed: ' + p.name);
      return { product: p, product_id: p.id, name: p.name, category: p.category, qty, unit_price: p.price, unit_cost: p.cost ?? 0, weight_mg: p.weight_mg ?? 0, line_total: p.price * qty };
    });
    checkLimits(d, s, member, lines);

    const subtotal = integer(sum(lines, l => l.line_total), 'total'), discount = integer(b.discount ?? 0, 'discount', subtotal);
    if (discount) permit(u, s, 'pos.discount');
    const discountReason = discount ? required(b.discount_reason, 'discount reason', 500) : '';
    const total = subtotal - discount, cash = integer(b.cash_amount, 'cash'), card = integer(b.card_amount, 'card'), tender = integer(b.cash_tender ?? cash, 'cash tender');
    if (cash + card !== total || tender < cash || (!cash && tender)) err(400, 'Payment must equal total');

    let payment = null;
    if (card) {
      payment = d.find('payments', s.id, required(b.payment_id, 'card payment', 100));
      if (payment.status !== 'approved' || payment.sale_id || payment.amount !== card || payment.cashier_id !== u.id) err(409, 'Card payment is not approved for this sale');
      d.put('payments', s.id, { ...payment, sale_id: k });
    }
    lines = lines.map(({ product, ...line }) => {
      if (product.lot_tracked) line.lots = takeLots(d, s, product, line.qty);
      d.moveStock(s.id, product, -line.qty, 'sale', k);
      return line;
    });
    const counter = d.get('counters', s.id, 'receipt')?.value ?? 0;
    d.put('counters', s.id, { id: 'receipt', value: counter + 1 });
    const sale = { id: k, receipt_no: counter + 1, shift_id: shift.id, cashier_id: u.id, cashier_name: u.name, member_id: member?.id ?? null, member_name: member?.full_name ?? 'Walk-in',
      items: spread(lines, discount), subtotal, discount, discount_reason: discountReason, total, vat_rate_bp: s.vat_rate_bp ?? 0, tax: taxOf(total, s.vat_rate_bp ?? 0),
      cash_amount: cash, card_amount: card, cash_tender: tender, change: tender - cash, payment_method: cash && card ? 'split' : card ? 'card' : 'cash',
      payment_id: payment?.id ?? null, card_reference: payment?.reference ?? '', status: 'completed', created_at: now(), currency: s.currency, store_name: s.name, fingerprint };
    d.put('sales', s.id, sale); d.audit(s, u, 'sale_complete', sale.id, { total, discount });
    return sale;
  },
  void({ d, u, s, id, b }) {
    permit(u, s, 'pos.void');
    const sale = d.find('sales', s.id, id);
    if (sale.status !== 'completed') err(409, 'Already voided');
    if (sale.returned) err(409, 'Sale has returns; return the remaining items instead');
    const shift = d.find('shifts', s.id, sale.shift_id);
    if (shift.status !== 'open') err(409, 'Closed shift: use a return');
    if (shift.user_id !== u.id) permit(u, s, 'cashups.manage');
    const reason = required(b.reason, 'reason', 500);
    for (const line of sale.items) restock(d, s, line, line.qty, 0, 'void', id);
    refund(d, s.id, { amount: sale.card_amount, sale_id: id, payment_id: sale.payment_id, reason });
    d.audit(s, u, 'sale_void', id, { reason, cash: sale.cash_amount, card: sale.card_amount });
    return d.put('sales', s.id, { ...sale, status: 'voided', void_reason: reason, voided_at: now() });
  },
  // A return after the fact: money goes back to card first (as outstanding), then cash from the current drawer.
  return({ d, u, s, id, b }) {
    permit(u, s, 'pos.return');
    const k = key(b.idempotency_key), existing = d.get('returns', s.id, k);
    if (existing) { if (existing.sale_id !== id) err(409, 'Return key in use'); return existing; }
    const sale = d.find('sales', s.id, id), shift = liveShift(d, s, u) ?? err(409, 'Open a shift first');
    if (sale.status !== 'completed') err(409, 'Sale is voided');
    if (!Array.isArray(b.items) || !b.items.length || new Set(b.items.map(x => x.product_id)).size !== b.items.length) err(400, 'Invalid items');
    const reason = required(b.reason, 'reason', 500), returned = { ...sale.returned };
    const items = b.items.map(x => {
      const line = sale.items.find(i => i.product_id === x.product_id) ?? err(400, 'Item not on sale');
      const already = returned[line.product_id] ?? 0, qty = positive(x.qty, 'quantity', line.qty - already);
      const net = line.net ?? line.line_total, part = n => Math.round(net * n / line.qty);
      returned[line.product_id] = already + qty;
      if (b.restock === true) restock(d, s, line, qty, already, 'return', k);
      return { product_id: line.product_id, name: line.name, qty, unit_cost: line.unit_cost ?? 0, amount: part(already + qty) - part(already) };
    });
    const amount = sum(items, i => i.amount), cardBack = sum(d.list('returns', s.id).filter(r => r.sale_id === id), r => r.card_amount);
    const card = Math.min(amount, sale.card_amount - cardBack), cash = amount - card;
    refund(d, s.id, { amount: card, sale_id: id, payment_id: sale.payment_id, reason });
    d.put('sales', s.id, { ...sale, returned });
    d.audit(s, u, 'sale_return', id, { reason, amount, restocked: b.restock === true });
    return d.put('returns', s.id, { id: k, sale_id: id, shift_id: shift.id, cashier_id: u.id, items, amount, cash_amount: cash, card_amount: card, tax: taxOf(amount, sale.vat_rate_bp ?? 0), reason, restocked: b.restock === true, created_at: now() });
  },
};
