OmniPOS Pro — Architecture & Design Blueprint

**Document type:** Consolidated product, architecture, design and compliance blueprint  
**Product:** OmniPOS Pro — multi-store cannabis retail point of sale  
**App status:** Built, unpublished (no live URL yet)  
**Prepared:** 26 December 2026  
**Audience:** Owner/operator, platform administrator, store managers, technical maintainers, compliance advisers

> **How to use this document.** Sections 1–3 explain what the system is and who it is for. Sections 4–10 are the technical and design blueprint. Section 11 covers South African regulatory alignment (SAHPRA, SAPS, POPIA) and, importantly, states what the software does **not** do. Sections 12–15 cover operations, testing, roadmap and appendices.  
> **Legal note:** Section 11 is operational guidance, not legal advice. Cannabis law in South Africa is unsettled and changing. Confirm your specific licence, product and premises model with SAHPRA, your responsible pharmacist, SAPS and a cannabis attorney before trading.

---

## Table of contents

1. [Executive summary](#1-executive-summary)
2. [Product definition and scope](#2-product-definition-and-scope)
3. [Operating model, personas and permissions](#3-operating-model-personas-and-permissions)
4. [System architecture](#4-system-architecture)
5. [Data architecture](#5-data-architecture)
6. [Functional specification](#6-functional-specification)
7. [Permission and enforcement architecture](#7-permission-and-enforcement-architecture)
8. [Offline and resilience model](#8-offline-and-resilience-model)
9. [Design system and UX blueprint](#9-design-system-and-ux-blueprint)
10. [Security and privacy architecture](#10-security-and-privacy-architecture)
11. [Regulatory alignment: SAHPRA, SAPS and POPIA](#11-regulatory-alignment-sahpra-saps-and-popia)
12. [Operations, deployment and onboarding](#12-operations-deployment-and-onboarding)
13. [Testing and QA strategy](#13-testing-and-qa-strategy)
14. [Roadmap and compliance backlog](#14-roadmap-and-compliance-backlog)
15. [Appendices](#15-appendices)

---

## 1. Executive summary

OmniPOS Pro is a cloud-based, multi-tenant point-of-sale and retail operations system built for licensed cannabis retail environments. It combines:

- a fast, touch-friendly **sales terminal** with member lookup, member-specific recommendations, split payments, 80mm thermal receipts and email receipts;
- **inventory and catalog management**, including Leafly menu import, terpene data, product imagery and full-store stocktake;
- **member records** with tiers, ID-verification status and complete purchase history;
- **shift and cash-up control** with opening float, expected drawer, counted cash and variance;
- **reporting** on revenue, payment mix, top sellers and low stock;
- a **centralised platform administration layer** where one platform owner creates stores, controls modules and subscriptions, defines global role templates and sets per-store delegation boundaries;
- a **delegated staff management model** where store managers can run their own team without ever gaining platform powers;
- a **server-enforced permission model** with database-level store isolation, role boundaries, self-escalation blocks and audit logging.

The system is designed around four ideas:

1. **One platform, many independent stores.** Every record is scoped to a store; store users cannot read or write another store's data.
2. **Central ownership, delegated operations.** The platform administrator owns stores, modules, subscriptions and the outer permission ceiling. Store managers operate inside that ceiling.
3. **The terminal must keep selling.** Product and member data cache locally; sales queue offline and replay with conflict-safe stock reconciliation.
4. **Every sensitive action leaves a trail.** Voids, stock adjustments, price changes, member suspensions, staff and permission changes, boundary changes and admin actions are recorded with actor, target, store and timestamp.

**What it is not:** it is not a seed-to-sale cultivation system, not a pharmacy dispensing system, not a SAHPRA certification, not a fiscal cash register and not a substitute for a licence. Section 11.7 lists the gaps plainly.

---

## 2. Product definition and scope

### 2.1 Product statement

> A multi-tenant retail operating system for cannabis storefronts: sell accurately, control stock, know your members, reconcile cash, govern staff, and keep an audit trail — across one store or many.

### 2.2 Capability map (what the software does today)

| Domain | Capability | Where it lives |
|---|---|---|
| Selling | Product grid, category filter, search, stock-aware cart, quantity control, product detail panel | POS terminal (`/`) |
| Selling | Member lookup by name/code, walk-in sales, member purchase recommendations | Cart panel |
| Selling | Cash, card and split payments, change calculation | Cart panel |
| Selling | Shift-gated selling (no shift, no sale) | Terminal + shift dialog |
| Selling | 80mm thermal receipt preview and print | Receipt dialog |
| Selling | Email receipt to member or another address | Receipt dialog + `send_receipt` |
| Selling | Void with required reason, stock return, refund split, audit | Sales history |
| Catalog | Product CRUD, category, strain, THC/CBD, terpenes, price, cost, stock, low-stock threshold, active flag | Inventory |
| Catalog | Product photo upload or AI-generated placeholder (never overwrites an existing photo) | Inventory + `generate_product_image` |
| Catalog | Leafly public menu import: preview, selective import, update-by-name, terpenes | Leafly sync |
| Stock | Low-stock and out-of-stock states | Product grid + inventory |
| Stock | Full-store stocktake with variance preview and batch apply | Stocktake panel |
| Members | Create/edit members, tier, contact details, ID-verified flag, notes | Members |
| Members | Suspend/reactivate members with audit | Members |
| Members | Purchase history per member | Member history dialog |
| Shifts | Open shift with float and notes | Terminal |
| Shifts | Live shift summary: cash, card, total takings, expected drawer, average sale, split count | Terminal + cash-ups |
| Shifts | Close shift with counted cash and variance | Cash-ups |
| Shifts | Shift history table | Cash-ups |
| Reporting | Revenue, payment mix trend, top products, low-stock alerts, date ranges | Reports |
| Governance | Audit trail with filters and printable export | Cash-ups → Audit trail |
| Platform | Create/edit stores, status, plan, SLA fee, currency, modules | Admin |
| Platform | Global role templates | Admin → Platform roles |
| Platform | Per-store manager permission boundaries | Admin → Permission boundaries |
| Platform | All-store staff roster and cross-store staff creation | Admin → Team |
| Store team | Staff creation, role assignment, per-user permission overrides, suspend/reactivate | Team |
| Store team | Store-level custom roles (if the boundary allows it) | Team → Roles |
| Access | Login, registration, password reset, MFA screens | Auth pages |
| Resilience | Local catalog cache and offline sales queue with stock merge | Offline library |

### 2.3 Explicit non-goals (current build)

- No cultivation, harvest, batch or seed-to-sale tracking.
- No prescription/script capture or pharmacist dispensing workflow.
- No fiscal tax invoicing or SARS cash-register integration.
- No age/ID document scanning or biometric verification.
- No CCTV, access-control or physical security integration.
- No customer-facing e-commerce storefront.
- No supplier purchase orders, receiving or accounts payable.
- No payroll, time-and-attendance or scheduling.
- No automated purchase-limit enforcement (allocation fields are recorded, not enforced).

These are deliberately listed so the business does not assume coverage that does not exist. Section 14 proposes how to close the important ones.

### 2.4 Business value by role

| Role | What the system does for them |
|---|---|
| Owner / platform admin | Sees every store, controls what each store can use, sets who may delegate what, can suspend a store or a person, sees consolidated revenue and SLA billing |
| Store manager | Runs the roster, creates staff, sets roles within an approved ceiling, closes shifts, voids with a reason, reviews reports and audit |
| Supervisor | Sells, manages stock and members, manages cash-ups, views reports and audit (depending on role permissions) |
| Cashier / budtender | Sells quickly, looks up members, takes cash/card/split, prints or emails receipts |
| Compliance reviewer | Reads a chronological audit trail of sensitive actions, exportable for inspection |
| Bookkeeper | Uses shift totals, payment split and sales history to reconcile daily takings |

---

## 3. Operating model, personas and permissions

### 3.1 Tenancy model

- **Platform** — one deployment, owned by the platform administrator (`User.role = "admin"`).
- **Store** — an isolated client workspace: catalog, members, sales, shifts, staff, roles and audit all carry `store_id`.
- **User** — an authenticated person. Platform admins have no store; store users belong to exactly one store.
- **StaffAccess** — the authoritative store-level access record for a user: role, effective permissions, status.
- **StoreRole** — a reusable permission template. `store_id = "*"` means a platform-wide template; any other value means a store-owned role.

A person can hold only one StaffAccess record. Platform administrators are not staff records and are managed only at platform level.

### 3.2 Role model

Four built-in platform templates ship with the app:

| Role key | Label | Intended use | Default permissions (count) |
|---|---|---|---|
| `store_manager` | Store manager | Runs the store and its team | 14 |
| `supervisor` | Supervisor | Senior floor operator | 11 |
| `cashier` | Cashier | Till operator with member handling | 6 |
| `budtender` | Budtender | Sales-focused floor staff | 4 |

Store managers can create custom store roles only when the platform admin enables it for that store, and only inside the delegated permission ceiling.

### 3.3 Permission catalog

Seventeen permissions in six functional groups. Three are **platform-only** and can never be granted to store staff or included in a manager boundary.

| Permission key | Label | Group | Platform-only |
|---|---|---|---|
| `pos.sell` | Process sales | Point of sale | No |
| `pos.void` | Void completed sales | Point of sale | No |
| `inventory.view` | View inventory | Inventory | No |
| `inventory.manage` | Edit products & stock | Inventory | No |
| `members.view` | View members | Members | No |
| `members.manage` | Manage members | Members | No |
| `cashups.operate` | Open & close own shift | Cash-ups | No |
| `cashups.manage` | Manage all shifts & cash-ups | Cash-ups | No |
| `reports.view` | View reports | Reports | No |
| `staff.view` | View staff | Staff | No |
| `staff.manage` | Create & edit staff | Staff | No |
| `staff.roles` | Create store roles | Staff | No |
| `audit.view` | View audit trail | Governance | No |
| `store.settings` | Edit store settings | Store | No |
| `finance.manage` | Financial administration | Platform only | **Yes** |
| `modules.manage` | Manage store modules | Platform only | **Yes** |
| `subscription.manage` | Manage subscription & SLA | Platform only | **Yes** |

### 3.4 Delegation boundary (per store)

Each store carries three boundary fields, editable only by the platform administrator:

| Field | Meaning | Default |
|---|---|---|
| `manager_delegable_roles` | Role keys a manager may assign | `cashier`, `budtender` |
| `manager_delegable_permissions` | Permissions a manager may grant or override | `pos.sell`, `pos.void`, `inventory.view`, `members.view`, `members.manage`, `cashups.operate` |
| `manager_can_create_roles` | Whether managers may define custom store roles | `false` |

Rules baked into the boundary:

- The `store_manager` role is **never** delegable.
- Platform-only permissions are stripped from any boundary, even if submitted.
- A manager can never grant a permission they do not themselves hold.
- A manager can never exceed the store ceiling.

### 3.5 Store modules

The platform admin can enable or disable five modules per store: `pos`, `inventory`, `members`, `cashups`, `reports`. Disabled modules disappear from the sidebar and mobile “More” menu. The Team area is governed by staff permissions, not modules.

### 3.6 Store status

`trial`, `active`, `suspended`. A suspended store blocks non-admin users with a “Store suspended” screen; platform admins can still switch in to inspect. Staff status is separately `active` or `suspended` on StaffAccess.

---

## 4. System architecture

### 4.1 Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, React Router 6, Tailwind CSS, shadcn/ui, lucide-react |
| Charts | Recharts |
| Data access | Base44 JS SDK (`@/api/base44Client`) |
| Backend runtime | Base44 hosted backend functions (Deno), `base44/functions/*/entry.ts` |
| Database | Base44 entities with row-level security (RLS) |
| Auth | Base44 auth (email/password, Google, reset, MFA screens) |
| Integrations | Core `InvokeLLM`, `GenerateImage`, `SendEmail`, `UploadFile` |
| Hosting | Base44 hosting; publishing via the editor’s Publish button |

### 4.2 Runtime topology

```
┌─────────────────────────────────────────────────────────────────────┐
│                         Browser / installed app                     │
│                                                                     │
│  React SPA ── StoreContext (identity, store, access, catalog)       │
│     │            │                                                  │
│     │            ├── localStorage cache: products, members, store   │
│     │            └── localStorage queue: offline sales              │
│     │                                                               │
│     ├── Pages: POS · Inventory · Members · Cash-ups · Reports       │
│     │          Team · Admin · Auth                                  │
│     └── UI: shadcn components, ResponsiveDialog, receipt renderer   │
└───────────────┬─────────────────────────────────────────────────────┘
                │ Base44 SDK (user token)
                ▼
┌─────────────────────────────────────────────────────────────────────┐
│                          Base44 platform                            │
│                                                                     │
│  Auth ── User records ── RLS on every entity                        │
│                                                                     │
│  Entities: Store · StaffAccess · StoreRole · Product · Member       │
│            Sale · Shift · AuditLog                                  │
│                                                                     │
│  Backend functions:                                                 │
│    manage_staff      → staff, roles, boundaries, modules (enforced) │
│    leafly_sync       → public menu import via LLM + web context     │
│    generate_product_image → AI placeholder imagery                  │
│    send_receipt      → formatted receipt email                      │
└─────────────────────────────────────────────────────────────────────┘
```

### 4.3 Request and data flow

**Sale:** cart built in memory → `Sale.create` (user token, RLS store check) → `Product.bulkUpdate` stock deduction → receipt snapshot → optional print/email. On failure: sale pushed to the local queue and retried on reconnect.

**Access resolution:** `auth.me()` → if `role === "admin"`, full platform permissions; otherwise `StaffAccess.filter({ user_id })` → role + permission array + status. `Store` is loaded from the user’s `store_id` (or the staff record’s store), then products and members are loaded once and cached.

**Staff change:** UI calls `manage_staff` → function authenticates the caller, resolves their authority, validates store scope, role, permissions and boundary → writes `StaffAccess` (service role) → mirrors `pos_role`/`store_id` on the User for display → writes an `AuditLog`.

**Boundary change:** platform admin only → validates roles exist for the store, strips the manager role and platform-only permissions → updates `Store` → audit.

### 4.4 Application structure

```
src/
  App.jsx                     router + auth gate
  pages/
    Home.jsx                  POS terminal
    Inventory.jsx             catalog, product editor, stocktake, Leafly
    Members.jsx               member register
    Cashups.jsx               shifts, sales history, audit
    Reports.jsx               analytics
    Team.jsx                  staff + store roles
    Admin.jsx                 platform console
    Login/Register/...        seeded auth pages
  components/
    AppLayout.jsx             sidebar, mobile nav, offline banner, suspension gates
    pos/                      ProductGrid, CartPanel, ProductDetailPanel,
                              ShiftDialog, ShiftSummary, ShiftSummaryDialog,
                              ReceiptDialog, SalesHistoryPanel, VoidSaleDialog
    inventory/                StocktakePanel, CatalogSyncPanel
    members/                  MemberPicker, MemberHistoryDialog, MemberPurchaseLog
    staff/                    StaffPanel, StaffFormDialog, RolesPanel, RoleDialog
    admin/                    BoundaryDialog
    audit/                    AuditTrailPanel
    ui/                       shadcn primitives + image
  lib/
    StoreContext.jsx          identity, store, access, catalog, shift
    permissions.js            catalog, presets, modules, labels
    offline.js                cache + queue + flush
    receipt.js                80mm markup + print
    audit.js                  client-side audit helper
    format.js                 money formatting
    ui.js                     chip styles (tier, strain, stock)
base44/
  entities/                   Store, StaffAccess, StoreRole, Product, Member,
                              Sale, Shift, AuditLog
  functions/                  manage_staff, leafly_sync,
                              generate_product_image, send_receipt
```

### 4.5 Rendering strategy

- Single-page app, protected routes under `ProtectedRoute`; all authenticated pages share `AppLayout`.
- Terminal uses a fixed viewport shell: header, product area, optional detail column (≥1280px), cart column (34%, max 448px). Mobile uses a floating cart pill and a bottom-sheet drawer.
- Dialogs are unified through `ResponsiveDialog`: centered dialog on desktop, bottom sheet on mobile.
- Lists are server-paged with explicit limits (500 products/members, 200–500 sales, 300 audit rows). No client-side full-table scans beyond those pages.

---

## 5. Data architecture

### 5.1 Relationship map

```
Store 1 ──── * Product
  │ 1
  ├────────── * Member
  ├────────── * Sale ────── * SaleItem (embedded array)
  ├────────── * Shift
  ├────────── * AuditLog
  ├────────── * StoreRole        (store-owned roles)
  └────────── * StaffAccess ──── 1 User

StoreRole (*, store_id="*") ── platform templates
User 1 ──── 0..1 StaffAccess
```

### 5.2 Entity dictionary

#### Store

| Field | Type | Notes |
|---|---|---|
| `name` | string | Required |
| `code` | string | Short store code |
| `address`, `contact_email`, `contact_phone` | string | Receipt and contact details |
| `status` | enum | `trial` · `active` · `suspended` |
| `billing_plan` | enum | `starter` · `growth` · `enterprise` |
| `monthly_fee` | number | SLA fee |
| `currency` | string | Default `ZAR` |
| `leafly_api_key` | string | Reserved for catalog sync |
| `modules` | string[] | `pos`, `inventory`, `members`, `cashups`, `reports` |
| `manager_delegable_roles` | string[] | Boundary |
| `manager_delegable_permissions` | string[] | Boundary |
| `manager_can_create_roles` | boolean | Boundary |

#### StaffAccess

| Field | Type | Notes |
|---|---|---|
| `store_id` | string | Tenant key |
| `user_id` | string | App user |
| `email`, `full_name` | string | Roster display |
| `role` | string | Role key |
| `role_label` | string | Display label at assignment time |
| `permissions` | string[] | Effective permissions |
| `status` | enum | `active` · `suspended` |

Writes are admin-only at the database level; all legitimate writes go through `manage_staff` using the service role.

#### StoreRole

| Field | Type | Notes |
|---|---|---|
| `store_id` | string | `"*"` for platform template |
| `key` | string | Stable identifier |
| `label` | string | Display name |
| `permissions` | string[] | Template permissions |
| `system` | boolean | Built-in, not manager-editable |
| `active` | boolean | Availability |

#### Product

| Field | Type | Notes |
|---|---|---|
| `store_id` | string | Tenant key |
| `name` | string | Required |
| `category` | enum | flower, preroll, edible, concentrate, beverage, accessory, other |
| `strain_type` | enum | sativa, indica, hybrid, none |
| `thc_pct`, `cbd_pct` | number | Potency labels |
| `terpenes` | string[] | Imported from Leafly, manually editable |
| `price`, `cost` | number | Selling price, unit cost |
| `stock_qty`, `low_stock_at` | number | Stock and alert threshold |
| `leafly_id` | string | Optional catalog reference |
| `image_url`, `image_manual` | string / boolean | Photo and manual-override guard |
| `description`, `active` | string / boolean | Detail and terminal visibility |

#### Member

| Field | Type | Notes |
|---|---|---|
| `store_id` | string | Tenant key |
| `full_name` | string | Required |
| `member_code` | string | Till lookup code |
| `tier` | enum | bronze, silver, gold |
| `allocation_grams`, `used_grams_month` | number | Recorded, **not enforced** at checkout |
| `phone`, `email` | string | Contact and receipt |
| `id_verified` | boolean | Manual attestation only |
| `status` | enum | active, suspended |
| `notes` | string | Free text |

#### Sale

| Field | Type | Notes |
|---|---|---|
| `store_id`, `shift_id` | string | Scope and shift attribution |
| `member_id`, `member_name` | string | Blank/“Walk-in” for anonymous |
| `cashier_id` | string | Actor |
| `items` | object[] | Snapshot: product_id, name, qty, unit_price, line_total |
| `subtotal`, `discount`, `total` | number | Money |
| `cash_amount`, `card_amount` | number | Payment split |
| `payment_method` | enum | cash, card, split |
| `status` | enum | completed, voided |
| `void_reason` | string | Required on void |
| `stock_updates` | object[] | Snapshot used by offline replay |

Line items are immutable snapshots: renaming or repricing a product never rewrites history.

#### Shift

| Field | Type | Notes |
|---|---|---|
| `store_id`, `user_id`, `user_name` | string | Owner |
| `status` | enum | open, closed |
| `opening_float` | number | Counted at start |
| `opened_at`, `closed_at` | string | Timestamps |
| `cash_sales`, `card_sales` | number | Captured at close |
| `expected_cash` | number | Float + cash |
| `counted_cash`, `variance` | number | Cash-up result |
| `notes` | string | Handover notes |

#### AuditLog

| Field | Type | Notes |
|---|---|---|
| `store_id` | string | Tenant key |
| `user_id`, `user_name` | string | Actor |
| `type` | enum | sale_void, stock_adjustment, price_change, member_status, access_change, catalog_sync, staff_create, staff_status, role_change, permission_change, boundary_change, admin_action |
| `target`, `details` | string | What and how |
| `created_date` | auto | Timestamp |

#### User (platform built-in)

`id`, `email`, `full_name`, `role` (`admin` / `user`), plus app fields `store_id`, `pos_role` mirrored for display. Authorisation never trusts `pos_role`.

### 5.3 Row-level security matrix

| Entity | Read | Create | Update | Delete |
|---|---|---|---|---|
| Store | own store or admin | admin | admin | admin |
| StaffAccess | own store or admin | admin | admin | admin |
| StoreRole | global (`*`), own store, or admin | admin | admin | admin |
| Product | own store or admin | own store or admin | own store or admin | own store or admin |
| Member | own store or admin | own store or admin | own store or admin | admin |
| Sale | own store or admin | own store or admin | own store or admin | admin |
| Shift | own store or admin | own store or admin | own store or admin | admin |
| AuditLog | own store or admin | own store or admin | admin | admin |

Consequences:

- A store user cannot see another store’s catalog, members, sales, shifts, staff, roles or audit.
- A manager cannot write StaffAccess, StoreRole or Store directly through the SDK.
- Audit records can be added by store users but only admins can edit or delete them.
- Platform admins bypass store scoping by design and can switch stores in the sidebar.

### 5.4 Money and rounding

- All amounts are plain numbers in the store currency; display uses `Intl`-style formatting with two decimals (`R 1 234,56` via `en-ZA`).
- No tax engine, rounding rules or multi-currency conversion. One currency per store.
- Discounts exist on the Sale schema and receipt but are not exposed in the terminal UI today.

### 5.5 Data lifecycle

| Data | Lifetime | Deletion |
|---|---|---|
| Sales and shift records | Retained for reporting and audit; treat as permanent | Admin only |
| Audit records | Permanent by policy | Admin only (discouraged) |
| Members | Until deleted by an authorised user | Admin only |
| StaffAccess | Retained after suspension | Admin only |
| Local cache/queue | Browser storage | Cleared by user/browser or successful sync |

---

## 6. Functional specification

### 6.1 POS terminal (`/`)

**Purpose:** complete a sale in the fewest taps, without ever selling stock the store does not have.

**Layout**

- Header: store name and code, shift chip (tapping opens the shift summary) or “Start shift”.
- Product area: search, category chips, responsive card grid, stock badges, price, tap-to-add.
- Detail column (desktop ≥1280px): image, strain, THC/CBD, terpenes, description, quantity stepper, add to cart.
- Cart column (desktop): member, recommendations, lines, totals, payment, checkout.
- Mobile: floating cart pill; cart opens in a bottom drawer; product detail opens in a dialog.

**Rules**

1. No sale without an open shift. Attempting to add triggers the shift dialog.
2. Adding beyond available stock is blocked with a toast.
3. Cart quantity is capped by the stock snapshot taken at add time.
4. Checkout writes the sale, then deducts stock. If the sale write fails, the sale is queued locally and stock is still reduced locally.
5. Sale completion opens the receipt dialog with the sale snapshot.
6. Prices come from the product record at add time; changing a price later does not alter past carts or sales.

**Recommendations**

When a member is selected, the terminal reads that member’s last 200 completed sales and scores each product:

```
score(product) = Σ (quantity × recency weight)
recency weight: ≤30 days = 1.0 · 31–90 days = 0.5 · older = 0.25
```

The top four in-stock products appear as “Their usual — tap to add” and are sorted to the front of the product grid. Recommendations reset when the member changes.

### 6.2 Cart, payments and receipts

- Payment methods: cash, card, split. Split captures a cash portion; change is calculated from the cash tender.
- Cart supports increment/decrement and remove.
- Member selection is optional; blank means walk-in.
- Receipt dialog shows an 80mm preview, a Print action, and an email option:
  - If the member has an email on the sale, a switch “Email the member a copy” is on by default.
  - Turning it off reveals a free-text address field.
  - The receipt email is plain text, 32-character aligned, with currency formatting.
- Printing opens a sized window with `@page { size: 80mm auto; margin: 0 }`, a fixed 80mm body and a 72mm printable area.

### 6.3 Members (`/members`)

- Searchable register with tier, code, contact, ID-verified flag and status.
- Create/edit: name, code, tier, phone, email, ID verified, status, notes.
- Suspend/reactivate is audited as `member_status`.
- Purchase history opens the member’s sales with line items and totals.
- Members are cached locally for offline lookup at the till.
- Suspended members are visibly flagged in the picker but are not blocked from sale by the system — a deliberate operator-control gap to close if policy requires it.

### 6.4 Inventory (`/inventory`)

**Product list:** name, strain chip, category, price, cost, stock chip, edit/delete. Search by name. Managers only (permission `inventory.manage`) can edit.

**Product editor:** name, category, strain, price, cost, stock, low-stock threshold, THC, CBD, terpenes (comma-separated), photo upload or auto-generated image, Leafly ID, description, active flag. Price and cost changes are audited with before/after values.

**Images:** manual uploads always win (`image_manual`); the image function returns early whenever a photo already exists, so it never overwrites one. Otherwise the detail panel can request an AI-generated placeholder for a product without a photo; the generated URL is saved on the product. Product images are stored on public file URLs, which is appropriate for catalog imagery but must never be used for identity documents.

**Stocktake:** enter counted quantities per product (or load expected), see variance per row, apply in one batch. Applying logs a `stock_adjustment` audit entry with the count and up to ten product-level changes.

**Leafly sync:** paste a Leafly storefront URL or slug → backend function searches the public menu (up to 50 items) → preview table with select/deselect → import creates new products (zero stock) and updates matched products by name. Terpenes are imported when the source shows them and are preserved when a later sync has none.

### 6.5 Shifts and cash-ups (`/cashups`)

**Opening a shift:** float amount plus optional handover notes. All cash-ups compare against this float.

**Live shift summary:** cash sales, card sales, total takings, expected drawer, opening float, average sale, split-payment count. Accessible from the terminal shift chip and shown at the top of the cash-up screen.

**Closing:** the closer counts physical cash, enters it, sees variance (`counted − (float + cash sales)`), and closes. The shift stores cash/card totals, expected, counted and variance. Only the shift owner or a manager can close.

**History table:** staff member, opened/closed dates, float, cash, card, counted, variance badge.

**Sales history:** receipt number (last eight characters), date, member, item count, payment method, total, status. Voids are manager-only.

**Void:** requires a reason, marks the sale `voided`, returns stock, records the cash/card refund split and writes a `sale_void` audit entry. The sale remains visible.

**Audit trail:** filterable by type, person/target text and start date; printable export. New staff and permission event types are labelled and colour-coded.

### 6.6 Reports (`/reports`)

- Range selector: today, 7 days, 30 days.
- Four KPI cards: revenue, cash, card, transaction count.
- Stacked bar chart of cash vs card by day.
- Top products ranked by revenue, with quantity sold.
- Low-stock and out-of-stock chips based on each product’s threshold.
- Store-scoped only; no cross-store consolidation in the UI today.

### 6.7 Platform administration (`/admin`)

Admin-only console with four tabs:

1. **Stores** — create/edit name, code, address, contacts, currency, status, plan, SLA fee, modules, Leafly key. Store changes are audited.
2. **Team** — platform administrators listed read-only; all-store staff roster with add/edit/suspend and store assignment.
3. **Platform roles** — global role templates with permission checkboxes.
4. **Permission boundaries** — per-store view of delegable roles, delegable permissions and custom-role allowance, with an editor.

Boundary editor behaviour:

- Role list excludes `store_manager`.
- Permission list excludes platform-only permissions.
- Saving normalises the boundary server-side: unknown roles, reserved roles and platform-only permissions are stripped rather than trusted.

### 6.8 Team (`/team`)

Visible to users with `staff.view` or `staff.manage` (and platform admins).

- **Staff tab:** roster, add staff (email invite), edit role/permissions, suspend/reactivate. Managers see only roles and permissions inside their boundary; staff outside it display “admin managed” and cannot be edited by the manager.
- **Roles tab:** global templates (read-only for managers) and store roles. Creating or editing store roles requires `staff.roles`, the store’s `manager_can_create_roles` flag, and permissions inside the boundary.

### 6.9 Authentication and access surfaces

- Login, registration with OTP, forgot/reset password, MFA setup and MFA sign-in are seeded platform pages.
- Whether MFA is required is configured in the app’s Authentication settings, not in app code.
- First sign-in for invited staff requires them to accept the invite and set a password.

### 6.10 Notification and messaging surfaces

- Toasts for success/failure on every mutation.
- Offline banner in the shell.
- Suspended staff and suspended stores get full-screen blocking notices.
- No SMS, WhatsApp or push notifications are wired.

---

## 7. Permission and enforcement architecture

### 7.1 Three enforcement layers

| Layer | Mechanism | What it guarantees |
|---|---|---|
| Interface | `can(permission)` from StoreContext; route and action visibility | Users are not shown actions they cannot perform |
| Application | `manage_staff` backend function | Every staff/role/boundary/module mutation is validated against actor authority, store scope and ceiling |
| Database | RLS on every entity | Direct SDK calls cannot cross stores or write access-control records |

### 7.2 `manage_staff` contract

| Action | Who may call | Key validations |
|---|---|---|
| `list` | admin; manager with `staff.view`/`staff.manage` | Store must equal actor’s store |
| `create_staff` | admin; manager with `staff.manage` | Store match, active store, role exists, role in boundary, permissions inside boundary and actor’s own set, target not an admin, no existing access |
| `update_staff` | admin; manager with `staff.manage` | Store match, not self, target not admin, role in boundary, permission/role changes validated; status-only change preserves permissions |
| `create_role` | admin; manager with `staff.roles` + store flag | Store match, permissions inside boundary, reserved keys blocked |
| `update_role` | admin; manager with `staff.roles` + store flag | System roles blocked for managers, store match |
| `update_boundary` | admin only | Roles exist, `store_manager` stripped, platform-only permissions stripped |
| `update_modules` | admin only | Modules from the allowed set |

### 7.3 Escalation threat model

| Attack | Control |
|---|---|
| Manager grants themselves a higher role | Self-modification blocked; StaffAccess writes are admin-only |
| Manager edits their own User record to fake a role | Authorisation reads StaffAccess, never `pos_role`; StaffAccess is admin-write-only |
| Manager creates a platform administrator | Function never writes `User.role`; target admin accounts are rejected |
| Manager assigns `store_manager` | Reserved role blocked in both UI and function |
| Manager grants finance/module/subscription powers | Platform-only permissions stripped from boundaries and from any grant |
| Manager acts on another store’s staff | Store match enforced on every action |
| Manager creates a role with elevated permissions | Role permissions validated against boundary and actor’s own permissions |
| Manager suspends the store manager | Only delegable-role staff are editable; manager role is outside the boundary |
| Direct API write to StaffAccess/StoreRole/Store | RLS permits admin writes only |
| Staff member keeps using the app after suspension | App blocks on next load/focus; backend rejects staff actions; store-scoped data still readable until session ends (see 10.4) |
| Forged audit entries | Store users can create audit rows but cannot edit/delete them; admin-only modification |

### 7.4 Revocation semantics

- **Server:** every `manage_staff` call re-reads StaffAccess, so a revoked manager loses authority immediately.
- **Client:** StoreContext refreshes identity and access on window focus and when the tab becomes visible; a suspended user is blocked by the shell.
- **Limits:** existing browser sessions can still read store-scoped entities permitted by RLS until the session ends or the app reloads. Entity RLS cannot express “permission X required” for POS writes. This is documented rather than overstated.

---

## 8. Offline and resilience model

### 8.1 What is cached

| Key | Contents | Refresh |
|---|---|---|
| `infused_cache_current_store` | Active store record | On load/switch |
| `infused_cache_all_stores` | Store list (admin) | On load |
| `infused_cache_products_<store>` | Active product catalog | Background refresh; updated after each sale |
| `infused_cache_members_<store>` | Active members | Background refresh |
| `infused_offline_queue` | Sales that failed to write | Replayed on reconnect |

### 8.2 Sale replay

1. A failed sale write is queued with its line items and a stock snapshot.
2. On `online`, `flushQueue` runs with a single-flight guard so two triggers cannot double-send.
3. Each queued sale is created; failures remain queued.
4. After success, stock is re-merged against **current server stock**: sold quantities are summed per store from the queued sales and subtracted from the live catalog, rather than writing back stale absolute quantities.
5. The queue is rewritten with only unsent sales.

### 8.3 Offline boundaries

- You can keep selling from cached catalog and members.
- You cannot open a shift offline (requires the API); an already-open shift continues.
- Member creation, product edits, stocktake, voids and staff changes require connectivity.
- Receipt email requires connectivity; printing works offline.
- There is no service worker or full offline app shell.

---

## 9. Design system and UX blueprint

### 9.1 Design intent

A dark, high-contrast, instrument-panel aesthetic: charcoal surfaces, one vivid green accent, monospaced numbers, restrained borders, and no decorative gradients. The interface should feel like a calibrated terminal, not a consumer app.

### 9.2 Tokens

| Token | Value | Use |
|---|---|---|
| `--background` | `0 0% 4%` | App canvas |
| `--card` | `0 0% 10%` | Panels, tables |
| `--popover` | `0 0% 12%` | Menus, dialogs |
| `--foreground` | `0 0% 98%` | Primary text |
| `--muted-foreground` | `0 0% 64%` | Secondary text |
| `--primary` | `142 71% 45%` | Actions, active states, positive values |
| `--destructive` | `0 72% 51%` | Voids, deletions, errors |
| `--border` | `0 0% 18%` | Dividers, inputs |
| `--radius` | `0.5rem` | Cards, inputs, dialogs |
| Amber | `amber-300/400` | Low stock, warnings, variance over |
| Blue / violet / teal | utility palettes | Strain, role and audit type coding |

Custom utilities: `neon-glow` (primary border + soft outer glow), `dotgrid` (subtle dotted texture), `text-display` (fluid display heading), `scrollbar-thin`.

### 9.3 Typography

| Role | Family | Usage |
|---|---|---|
| Heading | Space Grotesk | Page titles, card titles, dialog titles |
| Body | Inter | All body copy, controls |
| Numeric / meta | `ui-monospace` | Prices, quantities, codes, timestamps, badges |

Numerals are always monospaced; this is a core legibility decision at the till.

### 9.4 Layout and responsive rules

| Breakpoint | Behaviour |
|---|---|
| < 768px (mobile) | Bottom tab bar (Sell, Stock, Members, Cash) + “More” drawer; cart as floating pill + bottom sheet; product detail in a dialog; page shell uses `100dvh` |
| 768–1279px | Persistent sidebar; terminal shows grid + cart, product detail in a modal |
| ≥ 1280px | Three-column terminal: grid, detail panel, cart |

Spacing rhythm: 4px base; panels 12–24px padding; page gutters 16–24px; tables use 10–16px cells. Touch targets are at least 36–44px on mobile.

### 9.5 Component language

- **Cards:** `rounded-md` or `rounded-lg`, 1px border, flat fill, no shadow except dialogs and the receipt preview.
- **Tables:** sticky header, uppercase 10px mono labels, hairline row dividers, hover tint.
- **Badges:** 9–10px uppercase mono, bordered, semantic colour.
- **Inputs:** dark fill, 1px border, focus ring in primary, monospace for numeric fields.
- **Dialogs:** `ResponsiveDialog` — centered on desktop, bottom sheet on mobile; title + description + scrollable body + footer action.
- **Empty states:** dashed border, icon, one sentence, next action where relevant.
- **Loading:** single accent spinner; no skeletons except where content is large.
- **Errors:** destructive toast with a specific cause where available; inline field errors in auth forms.

### 9.6 Screen-level UX notes

| Screen | Primary job | Key UX decisions |
|---|---|---|
| Terminal | Sell fast | Product cards optimised for tap; cart always visible on desktop; shift status persistent; recommendations reduce search time |
| Inventory | Find and fix stock | Search-first table; stock chip encodes state; editor groups commercial and compliance fields; stocktake is a separate mode to avoid accidental edits |
| Members | Identify and serve | Search by name/code; tier visible at a glance; history one click away |
| Cash-ups | Reconcile | Summary metrics before the count field; variance colour-coded; close action disabled until a count is entered |
| Reports | Understand the day | Range chips; four KPI cards; one chart; ranked list; low-stock action list |
| Team | Govern access | Role and permission checkboxes only show what the actor may delegate; out-of-boundary staff are visibly “admin managed” |
| Admin | Control the platform | Stores, staff, templates and boundaries separated into tabs; boundary editor states the platform-only exclusions in copy |

### 9.7 Accessibility and inclusivity

- Semantic labels on icon-only buttons (`aria-label`).
- Visible focus rings via `--ring`.
- Colour is never the only signal: labels accompany status colours.
- Numeric inputs use `inputMode` for mobile keypads.
- Known gaps: no formal WCAG audit; some 10px mono text is small; muted text on dark should be contrast-checked; keyboard traversal of custom dropdowns should be tested.

---

## 10. Security and privacy architecture

### 10.1 Identity and session

- Platform auth issues and validates sessions; app code never handles passwords or tokens directly.
- Routes are gated by `ProtectedRoute`; unauthenticated users are redirected to `/login`.
- Auth pages include login, registration with OTP, password reset and MFA.

### 10.2 Authorisation

- Client: `can(permission)` controls visibility and actions.
- Server: `manage_staff` re-derives authority from StaffAccess on every call.
- Database: RLS enforces tenant isolation and locks access-control writes to admins.
- Service role is used only inside `manage_staff` for access records and user mirroring, after authenticating the caller and validating the business rule.

### 10.3 Data protection in transit and at rest

- All traffic is HTTPS through the platform.
- Files: product photos use public URLs (catalog imagery). No identity documents are uploaded by the app today. If ID documents are added later, they must use private storage with signed URLs.
- Secrets: backend integrations use platform-managed credentials; no third-party API keys are stored in the frontend.

### 10.4 Known security limitations (be explicit)

1. RLS enforces **store** isolation, not **permission** isolation for every entity write. A suspended or low-permission user with a valid token could still attempt store-scoped writes (e.g. create a sale) until the session ends, because entity rules cannot evaluate StaffAccess.
2. Audit rows are append-only for store users but not cryptographically chained; an admin can edit or delete them.
3. Client-side feature gating is a UX control, not a security boundary; the server-side staff controls are the real boundary.
4. Offline queued sales are stored unencrypted in browser storage on that device.
5. Shared terminals rely on staff signing out; there is no PIN-per-cashier lock screen.

### 10.5 Privacy (POPIA-facing)

- Member records contain names, contact details, purchase history and an ID-verification flag — potentially special personal information when linked to health.
- Minimum controls: privacy notice, lawful basis, consent where required, access limited by role, retention policy, data-subject request process, operator agreement with the platform, and no unnecessary copies of identity documents.
- The app does not currently capture consent or automate retention. See 14.

---

## 11. Regulatory alignment: SAHPRA, SAPS and POPIA

> **Read this first.** OmniPOS Pro is a record-keeping and retail-control tool. It does **not** grant, imply or certify any licence, and it cannot make an otherwise unlawful sale lawful. Cannabis retail in South Africa is tightly restricted and the law is in flux. The positions below reflect publicly available information as of **26 December 2026** and must be confirmed with SAHPRA, SAPS, your responsible pharmacist and legal counsel before you trade.

### 11.1 Current legal landscape (summary)

| Instrument | Status | Practical effect |
|---|---|---|
| **Drugs and Drug Trafficking Act 140 of 1992** | In force | Dealing in cannabis remains a serious criminal offence. SAPS and SAHPRA have jointly reiterated this. |
| **Medicines and Related Substances Act 101 of 1965** | In force | SAHPRA licenses cultivation, manufacture, import, export and distribution/wholesale of medicinal cannabis; GMP/GACP, security, responsible pharmacist and record-keeping conditions apply. Licences are time-limited (commonly five years). |
| **Constitutional Court judgment (Prince, 2018)** | In force | Adults may possess, cultivate and consume cannabis **in private for private purposes**. This does not authorise sale or public dealing. |
| **Cannabis for Private Purposes Act 7 of 2024** | Assented 28 May 2024; **not yet commenced**; regulations still in draft/public comment | Will regulate private possession, cultivation and use. It does not create a commercial retail right. |
| **Municipal by-laws, zoning, trading and health permits** | In force | Storefront legality depends on land use, trading hours, signage, food handling (where applicable) and local health approvals. |

**Bottom line for a storefront:** selling cannabis to the public is only lawful where the activity and products fall inside a valid SAHPRA licence and the applicable pharmacy/medicines rules, or where another specific legal pathway applies. “Private use is legal” is not a retail licence. The software can support a licensed operation; it cannot create one.

### 11.2 What SAHPRA expects that a POS can help with

| SAHPRA-facing obligation | How OmniPOS supports it | Status |
|---|---|---|
| Controlled, auditable stock movement | Product-level stock, stocktake variances, sale deductions, void stock returns | **Supported** |
| Traceable transactions | Every sale stores item snapshot, cashier, member, shift, payment split, timestamp | **Supported** |
| Separation of duties | Platform admin / manager / supervisor / cashier roles, permission ceilings, no self-elevation | **Supported** |
| Access control and accountability | Named users, StaffAccess records, audit of staff and permission changes | **Supported** |
| Record retention and inspection | Sales history, shift history, audit trail with printable export | **Partially supported** — no formal retention lock, export is print-oriented |
| Responsible-person oversight | Role-based access; manager-only voids and cash-up control | **Partially supported** — no pharmacist-specific role or sign-off |
| Batch/lot traceability | — | **Not supported** |
| Expiry and recall control | — | **Not supported** |
| GMP/GACP, security, facility controls | — | **Out of scope** (operational, not software) |

### 11.3 What SAPS-facing controls look like in the app

SAPS enforces the Drugs and Drug Trafficking Act and related offences. The app cannot prevent a criminal act, but it can produce the records an inspector or investigating officer may ask for:

| Question an officer may ask | Where the app answers it |
|---|---|
| Who sold this, when, at which store? | Sale → cashier_id, shift_id, store_id, created_date |
| What exactly was sold? | Sale line items with product name, quantity, unit price |
| To whom? | Member name/code on the sale, or “Walk-in” |
| Was it paid for, and how? | cash_amount, card_amount, payment_method |
| Was stock reconciled? | Shift cash-up, stocktake audit entries, stock deductions |
| Who has access to the system? | Staff roster with roles, permissions and status |
| Who changed access, and when? | Audit types staff_create, staff_status, role_change, permission_change, boundary_change |
| Were any sales reversed? | Voided sales with reason, refund split and sale_void audit |
| Is the store currently allowed to operate? | Store status (`active` / `suspended`) and module configuration |

### 11.4 What the app records that supports a compliance file

- **Member identification:** `id_verified` flag, member code, contact details, status, notes.
- **Purchase history:** every completed sale linked to a member, with items and totals.
- **Daily reconciliation:** shift float, cash and card totals, counted cash, variance.
- **Inventory integrity:** stocktake counts and variances, low-stock thresholds.
- **Transaction reversals:** void reason and refund split.
- **Administrative accountability:** actor, target, store and timestamp for access changes.

### 11.5 What the app does **not** do (compliance gaps)

| Gap | Why it matters | Priority |
|---|---|---|
| No prescription/script capture or dispensing record | Required for scheduled medicinal dispensing under pharmacist oversight | High (if dispensing) |
| No batch/lot, expiry or COA attachment | Traceability, recalls, quality complaints | High |
| No purchase-limit or allocation enforcement | `allocation_grams` is recorded but checkout does not block | High |
| No age/ID document verification workflow | `id_verified` is a manual checkbox; no evidence, verifier or date | High |
| No SAHPRA licence register per store | Inspectors ask for licence type, number, expiry, responsible person | High |
| No recall or adverse-event workflow | Required for licensed medicinal operations | Medium |
| No VAT/tax invoice fields or fiscal receipt | Accounting and SARS requirements | Medium |
| No daily Z-report or shift-level financial statement | Cash reconciliation and audits | Medium |
| No POPIA consent capture, retention automation or DSAR tooling | Privacy compliance | High |
| No CCTV, access-control or panic integration | Physical security licence conditions | Out of scope |
| No tamper-evident audit chain | Evidential weight of logs | Medium |
| No read-access audit | “Who looked at this member?” questions | Medium |
| No offline compliance guarantee | Offline sales sync later; timestamps are client-generated | Medium |
| No staff identity at the till beyond login | Shared terminal accountability | Medium |

### 11.6 POPIA obligations the operator must satisfy

- **Lawful basis and notice:** tell members what you collect and why; obtain consent where relied upon.
- **Minimality:** do not store ID copies unless necessary; the current app stores only a verification flag.
- **Security safeguards:** named accounts, least privilege, device lock, no shared passwords.
- **Retention:** define how long member and transaction records are kept; the app does not expire them automatically.
- **Data subject rights:** a process to access, correct or delete a member record (deletion is admin-only in-app).
- **Operator agreement:** the platform processes data on your behalf; confirm the agreement and hosting location.
- **Special personal information:** cannabis purchase history can imply health information; treat it as sensitive.

### 11.7 Operator compliance checklist (outside the software)

1. Hold and display the correct licence(s) for every activity performed on the premises.
2. Confirm with SAHPRA and your responsible pharmacist whether your model is dispensing, wholesale or another licensed activity.
3. Confirm municipal zoning, trading hours, signage and health permits.
4. Maintain a written SOP covering refusal of sale, age verification, purchase limits, returns and voids.
5. Train every staff member on the SOP and record training.
6. Keep the SAHPRA licence, responsible-person details and expiry dates in the store file.
7. Maintain CCTV and physical security consistent with licence conditions.
8. Keep supplier batch/COA records alongside the POS records.
9. Reconcile cash daily and investigate every variance.
10. Review the audit trail weekly; investigate voids, stocktake variances and access changes.
11. Run a POPIA review and publish a privacy notice.
12. Review the law quarterly; the private-purposes Act and its regulations are still pending.

### 11.8 Recommended positioning

Describe the product as **“retail operations and record-keeping software for licensed cannabis businesses”** — never as “SAHPRA-compliant”, “SAPS-approved” or “legal to sell”. Compliance belongs to the licence holder and the operating procedure; the software provides the evidence trail.

---

## 12. Operations, deployment and onboarding

### 12.1 Deployment

- The app is **not yet published** and has no live URL. Publishing happens through the **Publish button at the top of the editor**.
- Once published, the app is reachable on its platform URL and can be connected to a custom domain from the dashboard’s Domains page.
- Backend functions deploy with the app; entity schema changes take effect on save.
- There is no separate staging environment inside the app; use a clone or a dedicated test store for change validation.

### 12.2 Store onboarding runbook

1. **Create the store** in Admin → Stores: name, code, address, contacts, currency, plan, fee.
2. **Set modules** appropriate to the client.
3. **Set the permission boundary**: delegable roles, delegable permissions, custom-role allowance.
4. **Create the store manager**: Admin → Team → Add staff, choose the store and `store_manager`.
5. **Manager accepts the invite**, signs in and confirms the Team page loads with only delegable roles.
6. **Create the roster**: cashiers, budtenders, supervisors as needed.
7. **Load the catalog**: manual entry or Leafly import; verify prices, stock and low-stock thresholds.
8. **Configure receipts**: store name, address, phone, currency.
9. **Open a test shift** with a float.
10. **Run a test sale** (cash, card, split), print and email a receipt.
11. **Void the test sale** with a reason and confirm stock returned and audit recorded.
12. **Close the shift** and confirm expected vs counted variance.
13. **Review the audit trail** for the full sequence.
14. **Hand over**: manager credentials, SOP, support contact.

### 12.3 Daily operating rhythm

| When | Action |
|---|---|
| Opening | Count float, open shift, check low-stock list, confirm device online |
| During trade | Sell, select members, print/email receipts, watch stock warnings |
| Handover | Open shift summary; note cash and card totals; add handover notes |
| Closing | Count drawer, close shift, investigate variance, void only with a reason |
| Weekly | Stocktake high-risk lines, review voids and audit trail, review reports |
| Monthly | Review staff access, role changes, plan/SLA, member data hygiene |

### 12.4 Backup and recovery

- Entity data lives in the platform database; local cache is disposable.
- Export critical reports (print audit, sales history) for your own records if required by your licence conditions.
- Keep a documented list of staff who should have access so access can be reconstructed.
- Never rely on browser storage as a record: the offline queue is a transport buffer, not an archive.

---

## 13. Testing and QA strategy

### 13.1 Required test accounts

| Account | Role | Purpose |
|---|---|---|
| Platform admin | `User.role = admin` | Stores, boundaries, global roles, all-store staff |
| Store manager | StaffAccess `store_manager` | Delegated staff management, voids, cash-ups |
| Supervisor | StaffAccess `supervisor` | Elevated floor operations without staff admin |
| Cashier | StaffAccess `cashier` | Sales, member lookup, own shift |

Invitations send real email, so accounts must be created with addresses the operator controls.

### 13.2 Permission test matrix

| Scenario | Expected |
|---|---|
| Manager opens Admin URL directly | “Admin access only” panel |
| Manager adds a cashier | Allowed inside boundary |
| Manager tries to assign `store_manager` | Blocked by function |
| Manager tries to grant `finance.manage` | Blocked; permission absent from UI and stripped by function |
| Manager edits own access | Blocked (self) |
| Manager suspends a supervisor | Blocked if supervisor is outside the boundary (“admin managed”) |
| Manager creates a custom role with custom roles disabled | Blocked |
| Manager enables custom roles via API call | Blocked (admin-only boundary action) |
| Cashier opens Team URL | “No staff access” |
| Suspended staff signs in | “Access suspended” screen |
| Suspended store, non-admin | “Store suspended” screen |
| Admin switches store | Data changes to that store only |
| Any store user queries another store’s product by ID | RLS denies |

### 13.3 Functional test cases

- Sale: cash, card, split, change, insufficient stock, no shift.
- Offline: sell offline, reconnect, verify queue drains once and stock decrements once.
- Receipt: print layout at 80mm, email to member, email to another address.
- Shift: open, summary, close, variance positive/negative/zero.
- Void: reason required, stock returns, audit written, totals exclude voided sales.
- Inventory: create/edit/delete, image upload, Leafly import preview and selective import, stocktake variance.
- Members: create, suspend, history accuracy, recommendation ranking.
- Reports: range filters, totals reconcile with sales list.
- Admin: store CRUD, module toggle removes nav, boundary save, global role create/edit.
- Audit: every sensitive action appears with actor, target and time.

### 13.4 Non-functional checks

- 500-product catalog renders and searches without jank.
- Terminal usable at 360px width.
- Printing produces no browser headers or extra margins.
- Session expiry redirects cleanly to login.
- RLS negative tests using a second store account.

---

## 14. Roadmap and compliance backlog

### P0 — before trading in a licensed environment

1. **Store licence register:** licence type, number, issuing authority, expiry, responsible pharmacist, conditions summary; surface in Admin and on the store record.
2. **Batch/lot and expiry on products:** batch number, harvest/pack date, expiry, supplier, COA reference; enforce expiry at sale.
3. **Purchase-limit enforcement:** daily/monthly gram and unit limits per member, configurable by product category; block or require manager override at checkout.
4. **Member verification evidence:** verification method, verifier, date, reference number; optional private-storage document with signed URLs.
5. **POPIA pack:** privacy notice, consent capture at member creation, retention settings, DSAR/export/delete workflow.
6. **Daily Z-report:** per-shift and per-day financial summary with payment split, voids, refunds and exportable PDF/CSV.

### P1 — operational maturity

7. COA attachments and recall workflow (flag batch, find affected sales, notify members).
8. Adverse-event and complaint log.
9. Pharmacist/dispensing module if the model requires prescriptions.
10. Returns workflow distinct from void.
11. VAT configuration and tax-invoice fields.
12. Tamper-evident audit (append-only + hash chain).
13. Read-access audit for member records.
14. Offline queue encryption and device-level PIN lock.

### P2 — scale and insight

15. Cross-store consolidated reporting for the platform owner.
16. Supplier purchase orders and receiving.
17. Loyalty and member credit.
18. CCTV/access-control integration.
19. Native mobile build with push notifications for low stock and variances.
20. Public catalog/e-commerce with age gating and collection.

---

## 15. Appendices

### 15.1 Route map

| Route | Page | Access |
|---|---|---|
| `/login`, `/register`, `/forgot-password`, `/reset-password`, `/mfa` | Auth | Public / signed-out |
| `/` | POS terminal | Authenticated staff |
| `/inventory` | Inventory (products, stocktake, Leafly) | Staff with inventory permissions |
| `/members` | Member register | Staff with member permissions |
| `/cashups` | Shifts, sales history, audit | Staff with cash-up/audit permissions |
| `/reports` | Reports | Staff with reports permission (nav-gated) |
| `/team` | Staff and store roles | `staff.view` / `staff.manage` |
| `/admin` | Platform console | Platform admin only |
| `*` | Not found | Public |

### 15.2 Permission presets

| Permission | Manager | Supervisor | Cashier | Budtender |
|---|:--:|:--:|:--:|:--:|
| `pos.sell` | ● | ● | ● | ● |
| `pos.void` | ● | ● | ● | |
| `inventory.view` | ● | ● | ● | ● |
| `inventory.manage` | ● | ● | | |
| `members.view` | ● | ● | ● | ● |
| `members.manage` | ● | ● | ● | |
| `cashups.operate` | ● | ● | ● | ● |
| `cashups.manage` | ● | ● | | |
| `reports.view` | ● | ● | | |
| `staff.view` | ● | ● | | |
| `staff.manage` | ● | | | |
| `staff.roles` | ● | | | |
| `audit.view` | ● | ● | | |
| `store.settings` | ● | | | |
| Platform-only | | | | |

### 15.3 Backend function contracts

| Function | Input | Output | Notes |
|---|---|---|---|
| `manage_staff` | `action` + action fields | `{ ok, staff/role/store }` or `{ error }` | Service-role writes after validation; audit on every mutation |
| `leafly_sync` | `{ url }` | `{ slug, found, items[] }` | LLM + web context; max 50 items; sanitised terpenes |
| `generate_product_image` | `{ product_id }` | `{ image_url, reused }` | Returns the existing image if present; otherwise generates and saves a placeholder |
| `send_receipt` | `{ to, receipt }` | `{ ok }` | Plain-text receipt; validated address; bounded items |

### 15.4 Local storage keys

| Key | Purpose |
|---|---|
| `infused_cache_current_store` | Active store |
| `infused_cache_all_stores` | Admin store list |
| `infused_cache_products_<storeId>` | Product cache |
| `infused_cache_members_<storeId>` | Member cache |
| `infused_offline_queue` | Pending offline sales |
| `infused_admin_store` | Last store chosen by an admin |

### 15.5 Glossary

| Term | Meaning |
|---|---|
| **RLS** | Row-level security: database rules restricting which records a user can read or write |
| **StaffAccess** | The authoritative record of a user’s store role, permissions and status |
| **Boundary** | The per-store set of roles and permissions a manager may delegate |
| **Ceiling** | The maximum permissions a store can ever grant to staff |
| **Platform-only** | Permissions reserved to the platform administrator and never delegable |
| **Shift** | A trading session with an opening float and a cash-up at close |
| **Variance** | Counted cash minus expected cash |
| **Z-report** | End-of-day financial summary (not yet implemented) |
| **COA** | Certificate of Analysis for a batch |
| **POPIA** | Protection of Personal Information Act 4 of 2013 |
| **SAHPRA** | South African Health Products Regulatory Authority |
| **SAPS** | South African Police Service |

### 15.6 Decision log (why the build looks like this)

| Decision | Rationale |
|---|---|
| Store-scoped RLS on every entity | Strongest available tenant isolation without custom backend for every read |
| StaffAccess separate from User | Prevents self-elevation through profile edits; gives one authoritative access record |
| Server-side `manage_staff` for all access changes | Client checks are UX; the server must be the boundary |
| Permission templates rather than free-form per-user grants only | Keeps roles understandable and auditable; overrides remain possible inside the boundary |
| Boundary stored on the store | The platform admin can configure each client independently |
| Platform-only permission set | Hard guardrail against a store acquiring financial, module or subscription control |
| Offline queue with server-side stock merge | Keeps the till selling without letting stale devices corrupt stock |
| Immutable sale line snapshots | Historical receipts and reports stay truthful after catalog changes |
| 80mm HTML receipt | Works with common thermal printers via the browser print dialog; no driver dependency |
| Dark, monospaced terminal UI | Legibility under store lighting and fast numeric scanning |
| Modules per store | Lets the platform sell tiered capability without code branches |

### 15.7 Document maintenance

- Update this blueprint whenever an entity, permission, module, route or compliance control changes.
- Re-check Section 11 quarterly and whenever a new Act, regulation or SAHPRA guideline is published.
- Keep the permission catalog, boundary defaults and this document in sync; the code is the source of truth for behaviour, this document for intent.

---

*End of blueprint.*
