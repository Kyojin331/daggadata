# DagaData

A self-contained, multi-store retail operations application based on the supplied OmniPOS Pro blueprint. **Version 0.1.0 — development foundation, not approved for live trading.** The public repository contains code and synthetic fixtures only.

## Run locally

Requires Node.js 24+ (built-in SQLite; no third-party runtime dependencies).

```sh
npm test
npm start -- --demo
```

Open http://127.0.0.1:3000.

| Demo account | Password |
| --- | --- |
| owner@example.test | DemoOwner!2026 |
| cashier@example.test | DemoCashier!2026 |

Demo mode is for synthetic data only. Never expose it to the internet. It persists data in `data/dagadata.sqlite`; use a separate database for any non-demo environment.

For a fresh non-demo local development database, set `DAGADATA_DB`, `DAGADATA_ADMIN_EMAIL`, and `DAGADATA_ADMIN_PASSWORD` (at least 12 characters) in your environment and run `npm start`. Admin credentials are used to bootstrap only an empty database; passwords are salted and scrypt-hashed. Default binding is loopback. The owner creates a store, selects it, creates staff from Team, loads test inventory, and opens a shift. Do not place actual personal data in the development system.

## Implemented

See [docs/api.md](docs/api.md). The screens cover everyday use; a few calls (custom sales date ranges, audit-chain verification, cross-store overview, editing suppliers) are API only.

- **Selling:** server-priced sales, order discounts, VAT, sequential receipt numbers, receipt text, voids, partial returns, idempotent retries.
- **Card:** slip-reference confirmation, unknown-outcome handling, outstanding-refund tracking. No terminal integration.
- **Stock:** movement ledger, stocktake, suppliers, receiving, lots with first-expiry-first selling, expiry blocking, recalls and affected-buyer lists.
- **Members and controls:** age check, verification and consent records, purchase limits, licence register, data export and erasure.
- **Cash:** shifts, paid in/out and safe drops, Z-report, variance.
- **Reports:** date-range summary, sales CSV, cross-store overview.
- **Access:** roles, delegation boundaries, password change, TOTP MFA, account lockout, hash-chained audit, database backup.

Back up a database with `npm run backup -- <new-file.sqlite>`.

## Architecture and changes from the blueprint

The supplied [source blueprint](docs/blueprint.md) describes an existing Base44 app but the GitHub repository was empty and no Base44 project source or credentials were provided. This implementation intentionally uses a portable Node HTTP server, SQLite and a plain browser SPA, not React/Base44. It is intended to provide a runnable base without external services. The blueprint is retained for intent, not as proof of implemented features or verified legal guidance.

`server.mjs` owns routing, store context and the one-transaction-per-request boundary; `lib/` holds the domain rules. `public/` contains the browser application. `tests/` exercises the actual HTTP API against an isolated database. SQLite single-process deployment serializes write transactions. Isolation is application-enforced by scoped queries; this is **not database-native RLS**.

## Important operational limitations

- Not production hardened: no email invites or self-service password recovery, hosted reverse proxy, encryption at rest, scheduled backups, restore drill or external security review. Keep bound to localhost.
- Offline sales are intentionally disabled.
- No card processor, fiscal integration, Leafly import, image handling or receipt email.
- Legal controls are record-keeping aids that are off until configured. They do not verify a licence or identity, certify compliance or authorise trading.
- The audit chain detects edits and mid-chain deletion, not removal of the newest entries.
- Lists are filtered in memory; this will need indexed queries at high volume.
- No formal accessibility, printer or load testing.

See [implementation backlog](docs/implementation-status.md) before deployment. Do not use real customer or regulated product records until these gaps are reviewed.
