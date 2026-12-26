# HTTP API

JSON over HTTP, cookie session. Writes need `Content-Type: application/json`. Money is integer cents, weight integer milligrams, VAT integer basis points (prices include VAT).

## Account
| Call | Body |
| --- | --- |
| `POST /api/login` | `email, password, code?` |
| `POST /api/logout` | |
| `POST /api/password` | `password, new_password` |
| `POST /api/mfa/setup`, `/enable`, `/disable` | `password` / `code` / `password, code` |
| `GET /api/me` | |
| `GET /api/overview` | platform owner: today's figures per store |
| `POST /api/stores` | platform owner |

## Store (`/api/stores/:store/…`)
| Area | GET | POST |
| --- | --- | --- |
| Admin | `staff`, `roles`, `audit?type=`, `audit-verify`, `licences` | `settings`, `licences[/:id]`, `staff[/:id]`, `roles` |
| Catalog | `products`, `suppliers`, `lots`, `movements?product=`, `lot-sales/:lot` | `products[/:id]`, `suppliers[/:id]`, `receive`, `stocktake`, `lot-adjust/:lot`, `lot-recall/:lot` |
| Members | `members`, `member-history/:id`, `member-recommendations/:id`, `member-export/:id` | `members[/:id]`, `member-erase/:id` |
| Selling | `sales?from=&to=`, `receipt/:sale`, `returns` | `checkout`, `void/:sale`, `return/:sale` |
| Card | `card-payments`, `refunds` | `card-payments[/:id[/reverse]]`, `refunds/:id` |
| Cash | `shifts`, `z-report/:shift` | `open-shift`, `cash-movement`, `close-shift/:shift` |
| Reports | `report?from=&to=`, `sales-export?from=&to=` (CSV) | |

## Card payments
The application does not talk to a card terminal. `standalone` records what the cashier saw on it.

- Create with `idempotency_key, amount` and, if already approved, `reference` (the slip number).
- States: `pending` → `approved` / `declined` / `cancelled` / `unknown`; `unknown` → `approved` / `declined` by a cash-up manager.
- A cashier with a `pending` or `unknown` payment cannot start another.
- `checkout` with a card amount needs `payment_id`: approved, unused, same cashier, exact amount.
- Voids and returns create an `outstanding` refund, completed by posting the refund reference.
- `provider: "simulator"` with `scenario` is available only in demo and test mode.

## Store settings (platform owner, off by default)
`vat_rate_bp`, `vat_number`, `require_licence`, `require_member`, `daily_limit_mg`, `monthly_limit_mg`, `utc_offset_minutes` (default 120).
