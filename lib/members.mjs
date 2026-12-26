import { randomUUID } from 'node:crypto';
import { now, err, required, bounded, integer, choice, date, localDay } from './core.mjs';
import { permit } from './db.mjs';

export const age = (s, dob) => { const today = localDay(s); return Number(today.slice(0, 4)) - Number(dob.slice(0, 4)) - (today.slice(5) < dob.slice(5) ? 1 : 0); };
const history = (d, s, id) => d.list('sales', s.id).filter(x => x.member_id === id && x.status === 'completed');

export const get = {
  members: ({ d, u, s }) => { permit(u, s, 'members.view'); return d.list('members', s.id); },
  // Reads of one person's purchases are audited (they can reveal health information).
  'member-history': ({ d, u, s, id }) => { permit(u, s, 'members.view'); d.find('members', s.id, id); d.audit(s, u, 'member_access', id, 'history'); return history(d, s, id).slice(0, 200); },
  'member-recommendations': ({ d, u, s, id }) => {
    permit(u, s, 'members.view'); d.find('members', s.id, id);
    const score = {};
    for (const sale of history(d, s, id).slice(0, 200)) {
      const days = (Date.now() - Date.parse(sale.created_at)) / 86400000, weight = days <= 30 ? 1 : days <= 90 ? 0.5 : 0.25;
      for (const i of sale.items) score[i.product_id] = (score[i.product_id] ?? 0) + (i.qty - (sale.returned?.[i.product_id] ?? 0)) * weight;
    }
    return d.list('products', s.id).filter(p => p.active && p.stock_qty > 0 && score[p.id] > 0).sort((a, b) => score[b.id] - score[a.id]).slice(0, 4);
  },
  // POPIA access request: everything held about one member.
  'member-export': ({ d, u, s, id }) => {
    permit(u, s, 'members.manage'); const member = d.find('members', s.id, id);
    d.audit(s, u, 'member_access', id, 'export');
    return { exported_at: now(), member, sales: d.list('sales', s.id).filter(x => x.member_id === id) };
  },
};

export const post = {
  members({ d, u, s, id, b }) {
    permit(u, s, 'members.manage');
    const prev = id ? d.find('members', s.id, id) : null;
    if (prev?.erased) err(409, 'Member record was erased');
    const v = { ...prev, ...b };
    const m = {
      id: prev?.id ?? randomUUID(), full_name: required(v.full_name, 'name'), member_code: required(v.member_code, 'member code', 50), tier: choice(v.tier ?? 'bronze', ['bronze','silver','gold'], 'tier'),
      email: bounded(v.email, 'email'), phone: bounded(v.phone, 'phone', 50), dob: date(v.dob, 'date of birth'), monthly_limit_mg: integer(v.monthly_limit_mg ?? 0, 'monthly limit'),
      id_verified: v.id_verified === true, verification_method: bounded(v.verification_method, 'verification method', 100), verification_ref: bounded(v.verification_ref, 'verification reference', 100),
      status: choice(v.status ?? 'active', ['active','suspended'], 'status'), notes: bounded(v.notes, 'notes'), consent: v.consent === true, created_at: prev?.created_at ?? now(),
    };
    if (m.dob && age(s, m.dob) < 18) err(409, 'Members must be 18 or older');
    m.consent_at = m.consent ? prev?.consent_at || now() : '';
    m.verified_at = m.id_verified ? prev?.verified_at || now() : '';
    m.verified_by = m.id_verified ? prev?.verified_by || u.id : '';
    if (d.list('members', s.id).some(x => x.id !== m.id && x.member_code === m.member_code)) err(409, 'Member code already exists');
    d.audit(s, u, 'member_status', m.id, { status: m.status, id_verified: m.id_verified, consent: m.consent });
    return d.put('members', s.id, m);
  },
  // POPIA deletion: identity is removed, transaction records stay for the statutory trail.
  'member-erase'({ d, u, s, id, b }) {
    permit(u, s, 'members.manage');
    if (!u.admin && u.role !== 'store_manager') err(403, 'Manager only');
    d.find('members', s.id, id); const reason = required(b.reason, 'reason', 500);
    for (const sale of d.list('sales', s.id)) if (sale.member_id === id) d.put('sales', s.id, { ...sale, member_name: 'Erased member' });
    d.audit(s, u, 'member_erased', id, { reason });
    return d.put('members', s.id, { id, full_name: 'Erased member', member_code: 'erased-' + id.slice(0, 8), tier: 'bronze', status: 'suspended', id_verified: false, erased: true, erased_at: now() });
  },
};
