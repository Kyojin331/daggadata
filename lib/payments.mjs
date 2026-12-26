// Card payments. The till never assumes a charge succeeded or failed: only an explicit
// outcome moves a payment out of pending/unknown, and an open one blocks another attempt.
import { randomUUID } from 'node:crypto';
import { now, err, required, bounded, positive, choice, key } from './core.mjs';
import { permit, allowed } from './db.mjs';

const OPEN = ['pending','unknown'];
const NEXT = { pending: ['approved','declined','cancelled','unknown'], unknown: ['approved','declined'] };

export function refund(d, sid, { amount, sale_id = null, payment_id = null, reason }) {
  if (!amount) return null;
  return d.put('refunds', sid, { id: randomUUID(), amount, sale_id, payment_id, reason, status: 'outstanding', reference: '', created_at: now() });
}
function settle(d, s, payment, status, reference) {
  if (status === 'approved') {
    if (!reference) err(400, 'Terminal slip reference required');
    if (d.list('payments', s.id).some(p => p.id !== payment.id && p.reference === reference && p.status === 'approved')) err(409, 'Slip reference already used');
  }
  return d.put('payments', s.id, { ...payment, status, reference, updated_at: now() });
}

export const get = {
  'card-payments': ({ d, u, s }) => {
    if (!allowed(u, s, 'pos.sell', 'cashups.manage', 'reports.view')) err(403, 'Permission denied');
    return d.list('payments', s.id).filter(p => p.cashier_id === u.id || allowed(u, s, 'cashups.manage', 'reports.view'));
  },
  refunds: ({ d, u, s }) => { if (!allowed(u, s, 'cashups.manage', 'reports.view')) err(403, 'Permission denied'); return d.list('refunds', s.id); },
};

export function createPayments({ simulator }) {
  return {
    'card-payments'({ d, u, s, id, sub, b }) {
      if (!id) {
        permit(u, s, 'pos.sell');
        const k = key(b.idempotency_key), amount = positive(b.amount, 'amount'), existing = d.get('payments', s.id, k);
        if (existing) { if (existing.cashier_id !== u.id || existing.amount !== amount) err(409, 'Payment key in use'); return existing; }
        const mine = d.list('payments', s.id).find(p => p.cashier_id === u.id && OPEN.includes(p.status));
        if (mine) err(409, 'Resolve the earlier card payment first: ' + mine.id);
        const shift = d.list('shifts', s.id).find(x => x.user_id === u.id && x.status === 'open') ?? err(409, 'Open a shift first');
        const provider = choice(b.provider ?? 'standalone', simulator ? ['standalone','simulator'] : ['standalone'], 'provider');
        let payment = { id: k, cashier_id: u.id, shift_id: shift.id, amount, provider, status: 'pending', reference: '', sale_id: null, created_at: now() };
        if (provider === 'simulator') {
          const outcome = choice(b.scenario ?? 'approved', ['approved','declined','unknown'], 'scenario');
          payment = settle(d, s, payment, outcome, outcome === 'approved' ? 'SIM-' + randomUUID().slice(0, 8) : '');
        } else if (b.reference) payment = settle(d, s, payment, 'approved', required(b.reference, 'reference', 100)); // one atomic step: nothing is left pending on error
        else d.put('payments', s.id, payment);
        d.audit(s, u, 'card_payment', k, { amount, status: payment.status });
        return payment;
      }
      const payment = d.find('payments', s.id, id), mine = payment.cashier_id === u.id;
      permit(u, s, mine ? 'pos.sell' : 'cashups.manage');
      if (sub === 'reverse') { // approved on the terminal but no sale was made
        permit(u, s, 'cashups.manage');
        if (payment.status !== 'approved' || payment.sale_id) err(409, 'Only an unused approved payment can be reversed');
        const reason = required(b.reason, 'reason', 500);
        refund(d, s.id, { amount: payment.amount, payment_id: id, reason });
        d.audit(s, u, 'card_payment', id, { status: 'reversed', reason });
        return d.put('payments', s.id, { ...payment, status: 'reversed', updated_at: now() });
      }
      const status = choice(b.status, ['approved','declined','cancelled','unknown'], 'status'), reference = bounded(b.reference, 'reference', 100);
      if (status === payment.status && reference === payment.reference) return payment;
      if (!NEXT[payment.status]?.includes(status)) err(409, `Payment is ${payment.status}`);
      if (payment.status === 'unknown') permit(u, s, 'cashups.manage');
      const next = settle(d, s, payment, status, reference);
      d.audit(s, u, 'card_payment', id, { from: payment.status, status, reference });
      return next;
    },
    // Confirms money went back on the terminal or bank side.
    refunds({ d, u, s, id, b }) {
      permit(u, s, 'cashups.manage');
      const r = d.find('refunds', s.id, id);
      if (r.status !== 'outstanding') err(409, 'Refund already completed');
      const reference = required(b.reference, 'reference', 100);
      d.audit(s, u, 'card_refund', id, { amount: r.amount, reference });
      return d.put('refunds', s.id, { ...r, status: 'completed', reference, completed_at: now(), completed_by: u.id });
    },
  };
}
