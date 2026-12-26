import { randomUUID } from 'node:crypto';
import { ALL, MODULES, DEFAULT_BOUNDARY, now, err, required, bounded, integer, choice, set, date, newPassword, cleanUser } from './core.mjs';
import { permit, allowed } from './db.mjs';

// Trading rules the platform owner sets per store. Zero / false means not enforced.
const SETTINGS = { vat_rate_bp: [0, 5000], daily_limit_mg: [0, 1e9], monthly_limit_mg: [0, 1e9], utc_offset_minutes: [120, 840] };
export function buildStore(b) {
  const s = {
    id: randomUUID(), name: required(b.name, 'store name'), code: required(b.code, 'code', 30), address: bounded(b.address, 'address'),
    contact_phone: bounded(b.contact_phone, 'phone', 50), contact_email: bounded(b.contact_email, 'email'), vat_number: bounded(b.vat_number, 'VAT number', 20),
    currency: choice(b.currency ?? 'ZAR', ['ZAR','USD','EUR','GBP'], 'currency'), status: choice(b.status ?? 'trial', ['trial','active','suspended'], 'status'),
    billing_plan: choice(b.billing_plan ?? 'starter', ['starter','growth','enterprise'], 'plan'), monthly_fee: integer(b.monthly_fee ?? 0, 'monthly fee'),
    modules: set(b.modules ?? MODULES, MODULES), boundary: DEFAULT_BOUNDARY, require_licence: b.require_licence === true, require_member: b.require_member === true, created_at: now(),
  };
  for (const [k, [fallback, max]] of Object.entries(SETTINGS)) s[k] = integer(b[k] ?? fallback, k.replaceAll('_', ' '), max);
  return s;
}

function manage(u, s, target) {
  permit(u, s, 'staff.manage');
  if (target && (target.id === u.id || target.admin || target.store_id !== s.id)) err(403, 'Protected staff');
  if (!u.admin && target && (!s.boundary.roles.includes(target.role) || target.permissions.some(p => !s.boundary.permissions.includes(p) || !u.permissions.includes(p)))) err(403, 'Admin-managed staff');
}

export const get = {
  staff: ({ d, u, s }) => { if (!allowed(u, s, 'staff.view', 'staff.manage')) err(403, 'Permission denied'); return d.users().filter(v => v.store_id === s.id && !v.admin).map(cleanUser); },
  roles: ({ d, u, s }) => { if (!allowed(u, s, 'staff.roles', 'staff.manage', 'staff.view')) err(403, 'Permission denied'); return d.roles(s.id); },
  audit: ({ d, u, s, query }) => { permit(u, s, 'audit.view'); const type = query.get('type'); return d.list('audit', s.id).filter(a => !type || a.type === type); },
  'audit-verify': ({ d, u, s }) => { permit(u, s, 'audit.view'); return d.verifyAudit(s.id); },
  licences: ({ d, u, s }) => { permit(u, s, 'store.settings'); return d.list('licences', s.id); },
};

export const post = {
  settings({ d, u, s, b }) {
    if (!u.admin) err(403, 'Platform owner only');
    const next = { ...s, ...buildStore({ ...s, ...b }), id: s.id, created_at: s.created_at, boundary: s.boundary };
    if (b.boundary) next.boundary = { roles: set(b.boundary.roles, d.roles(s.id).map(r => r.key).filter(k => k !== 'store_manager')), permissions: set(b.boundary.permissions, ALL), custom: b.boundary.custom === true };
    d.saveStore(next); d.audit(s, u, 'admin_action', s.id, 'Store settings/boundary updated'); return next;
  },
  licences({ d, u, s, id, b }) {
    if (!u.admin) err(403, 'Platform owner only');
    const prev = id ? d.find('licences', s.id, id) : {}, v = { ...prev, ...b };
    const licence = { id: prev.id ?? randomUUID(), type: required(v.type, 'licence type'), number: required(v.number, 'licence number', 100), authority: required(v.authority, 'authority'),
      expiry: date(v.expiry, 'expiry') || err(400, 'Invalid expiry'), responsible_person: bounded(v.responsible_person, 'responsible person'), conditions: bounded(v.conditions, 'conditions'), active: v.active !== false };
    d.audit(s, u, 'licence_change', licence.id, { before: prev, after: licence });
    return d.put('licences', s.id, licence);
  },
  staff({ d, u, s, id, b }) {
    const prev = id ? d.user(id) ?? err(404, 'Staff not found') : null;
    manage(u, s, prev);
    const r = d.roles(s.id).find(x => x.key === (b.role ?? prev?.role)) ?? err(400, 'Unknown role');
    const perms = set(b.permissions ?? (prev && r.key === prev.role ? prev.permissions : r.permissions), ALL);
    if (!u.admin && (!s.boundary.roles.includes(r.key) || r.key === 'store_manager' || perms.some(p => !s.boundary.permissions.includes(p) || !u.permissions.includes(p)))) err(403, 'Outside delegation boundary');
    const email = required(b.email ?? prev?.email, 'email').toLowerCase();
    if (!email.includes('@')) err(400, 'Invalid email');
    if (d.byEmail(email) && d.byEmail(email).id !== id) err(409, 'Email already used');
    const v = { ...prev, id: prev?.id ?? randomUUID(), email, name: required(b.name ?? prev?.name, 'name'), store_id: s.id, admin: false, role: r.key, permissions: perms,
      status: choice(b.status ?? prev?.status ?? 'active', ['active','suspended'], 'status'), password_hash: !prev || b.password ? newPassword(b.password) : prev.password_hash };
    // A manager resetting a password is also the recovery path: it clears lockout and, on request, MFA.
    if (b.password) Object.assign(v, { failed: 0, locked_until: 0 });
    if (b.reset_mfa === true) Object.assign(v, { mfa_secret: undefined, mfa_pending: undefined, mfa_step: 0 });
    d.saveUser(v); d.endSessions(v.id); d.audit(s, u, 'access_change', v.id, { role: v.role, permissions: perms, status: v.status, password_reset: !!(prev && b.password), mfa_reset: b.reset_mfa === true });
    return cleanUser(v);
  },
  roles({ d, u, s, b }) {
    permit(u, s, 'staff.roles');
    const scope = b.global && u.admin ? '*' : s.id, k = required(b.key, 'role key', 50);
    if (!/^[a-z][a-z0-9_]*$/.test(k)) err(400, 'Invalid role key');
    const prev = d.roles(s.id).find(x => x.key === k);
    if ((prev && prev.scope !== scope) || prev?.system) err(403, 'Protected role');
    const perms = set(b.permissions, ALL);
    if (!u.admin && (!s.boundary.custom || perms.some(p => !s.boundary.permissions.includes(p) || !u.permissions.includes(p)))) err(403, 'Outside delegation boundary');
    const r = { scope, key: k, label: required(b.label, 'label'), permissions: perms, system: false };
    d.saveRole(r); d.audit(s, u, 'role_change', k, { permissions: perms }); return r;
  },
};
