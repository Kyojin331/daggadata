import { randomUUID } from 'node:crypto';
import { CATEGORIES, now, err, required, bounded, integer, positive, choice, date, localDay } from './core.mjs';
import { permit, allowed } from './db.mjs';

export const sellableLot = (s, lot) => lot.status === 'active' && lot.qty > 0 && (!lot.expiry || lot.expiry >= localDay(s));

export const get = {
  products: ({ d, u, s }) => { if (!allowed(u, s, 'inventory.view', 'pos.sell')) err(403, 'Permission denied'); return d.list('products', s.id); },
  lots: ({ d, u, s }) => { permit(u, s, 'inventory.view'); return d.list('lots', s.id); },
  movements: ({ d, u, s, query }) => { permit(u, s, 'inventory.view'); const p = query.get('product'); return d.list('movements', s.id).filter(m => !p || m.product_id === p); },
  suppliers: ({ d, u, s }) => { permit(u, s, 'inventory.view'); return d.list('suppliers', s.id); },
  // Who bought from a lot, for recall notices.
  'lot-sales': ({ d, u, s, id }) => {
    permit(u, s, 'inventory.manage'); d.find('lots', s.id, id);
    return d.list('sales', s.id).filter(x => x.status === 'completed' && x.items.some(i => i.lots?.some(l => l.lot_id === id)))
      .map(x => { const m = x.member_id && d.get('members', s.id, x.member_id); return { sale_id: x.id, receipt_no: x.receipt_no, at: x.created_at, member_id: x.member_id, member_name: x.member_name, phone: m?.phone ?? '', email: m?.email ?? '' }; });
  },
};

export const post = {
  products({ d, u, s, id, b }) {
    permit(u, s, 'inventory.manage');
    const prev = id ? d.find('products', s.id, id) : null, v = { ...prev, ...b };
    const p = {
      id: prev?.id ?? randomUUID(), name: required(v.name, 'product name'), sku: bounded(v.sku, 'SKU', 50), barcode: bounded(v.barcode, 'barcode', 50),
      category: choice(v.category ?? 'other', CATEGORIES, 'category'), strain_type: choice(v.strain_type ?? 'none', ['sativa','indica','hybrid','none'], 'strain'),
      price: integer(v.price, 'price'), cost: integer(v.cost ?? 0, 'cost'), stock_qty: integer(v.stock_qty ?? 0, 'stock'), low_stock_at: integer(v.low_stock_at ?? 5, 'threshold'),
      weight_mg: integer(v.weight_mg ?? 0, 'weight', 1e7), lot_tracked: v.lot_tracked === true, active: v.active !== false,
      description: bounded(v.description, 'description'), terpenes: bounded(v.terpenes, 'terpenes'), thc_pct: integer(v.thc_pct ?? 0, 'THC', 100), cbd_pct: integer(v.cbd_pct ?? 0, 'CBD', 100),
      batch: bounded(v.batch, 'batch'), expiry: date(v.expiry, 'expiry'),
    };
    for (const code of ['sku','barcode']) if (p[code] && d.list('products', s.id).some(x => x.id !== p.id && x[code] === p[code])) err(409, code + ' already in use');
    const before = prev?.stock_qty ?? 0;
    if (p.lot_tracked && p.stock_qty !== before) err(409, 'Lot-tracked stock changes only through receiving and lot adjustment');
    if (prev && p.lot_tracked !== !!prev.lot_tracked && before) err(409, 'Stock must be zero to change lot tracking');
    d.moveStock(s.id, { ...p, stock_qty: before }, p.stock_qty - before, 'edit', p.id);
    d.audit(s, u, prev && prev.price !== p.price ? 'price_change' : 'stock_adjustment', p.id, { before: prev, after: p });
    return p;
  },
  stocktake({ d, u, s, b }) {
    permit(u, s, 'inventory.manage');
    if (!Array.isArray(b.counts) || !b.counts.length || b.counts.length > 500 || new Set(b.counts.map(c => c.id)).size !== b.counts.length) err(400, 'Invalid counts');
    const ref = randomUUID();
    const changes = b.counts.map(c => {
      const p = d.find('products', s.id, c.id);
      if (p.lot_tracked) err(409, 'Count lot-tracked stock per lot: ' + p.name);
      if (p.stock_qty !== c.expected) err(409, 'Stock changed: ' + p.name);
      const qty = integer(c.counted, 'count');
      d.moveStock(s.id, p, qty - p.stock_qty, 'stocktake', ref);
      return { id: p.id, before: p.stock_qty, after: qty };
    });
    d.audit(s, u, 'stock_adjustment', 'stocktake', changes);
    return { changes };
  },
  suppliers({ d, u, s, id, b }) {
    permit(u, s, 'inventory.manage');
    const v = { ...(id ? d.find('suppliers', s.id, id) : {}), ...b };
    const supplier = { id: id ?? randomUUID(), name: required(v.name, 'supplier name'), licence_no: bounded(v.licence_no, 'licence number', 100), contact: bounded(v.contact, 'contact'), active: v.active !== false };
    d.audit(s, u, 'supplier_change', supplier.id, supplier);
    return d.put('suppliers', s.id, supplier);
  },
  receive({ d, u, s, b }) {
    permit(u, s, 'inventory.manage');
    const p = d.find('products', s.id, b.product_id), qty = positive(b.qty, 'quantity', 1e6);
    const supplier = b.supplier_id ? d.find('suppliers', s.id, b.supplier_id) : null;
    const lot = { id: randomUUID(), product_id: p.id, supplier_id: supplier?.id ?? null, lot_no: bounded(b.lot_no, 'lot number', 100), coa_ref: bounded(b.coa_ref, 'COA reference'),
      packed_on: date(b.packed_on, 'pack date'), expiry: date(b.expiry, 'expiry'), received: qty, qty, unit_cost: integer(b.unit_cost ?? p.cost, 'unit cost'), status: 'active', received_at: now() };
    if (p.lot_tracked) {
      if (!lot.lot_no) err(400, 'Lot number required');
      if (lot.expiry && lot.expiry < localDay(s)) err(409, 'Lot already expired');
      d.put('lots', s.id, lot);
    }
    const next = d.moveStock(s.id, p, qty, 'receive', p.lot_tracked ? lot.id : lot.supplier_id);
    d.audit(s, u, 'stock_received', p.id, lot);
    return { product: next, lot: p.lot_tracked ? lot : null };
  },
  'lot-adjust'({ d, u, s, id, b }) {
    permit(u, s, 'inventory.manage');
    const lot = d.find('lots', s.id, id), p = d.find('products', s.id, lot.product_id), qty = integer(b.counted, 'count'), reason = required(b.reason, 'reason', 500);
    if (lot.status !== 'active') err(409, 'Lot is not active');
    d.moveStock(s.id, p, qty - lot.qty, 'lot-adjust', lot.id);
    d.audit(s, u, 'stock_adjustment', lot.id, { before: lot.qty, after: qty, reason });
    return d.put('lots', s.id, { ...lot, qty });
  },
  'lot-recall'({ d, u, s, id, b }) {
    permit(u, s, 'inventory.manage');
    const lot = d.find('lots', s.id, id), reason = required(b.reason, 'reason', 500);
    if (lot.status !== 'active') err(409, 'Lot already recalled');
    d.moveStock(s.id, d.find('products', s.id, lot.product_id), -lot.qty, 'recall', lot.id);
    d.audit(s, u, 'lot_recall', lot.id, { reason, quantity: lot.qty });
    return d.put('lots', s.id, { ...lot, status: 'recalled', recall_reason: reason, recalled_at: now() });
  },
};
