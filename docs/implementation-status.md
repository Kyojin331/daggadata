# Implementation status and release gates

The source blueprint is the product intent. This file distinguishes running code from planned work.

| Capability | Status |
| --- | --- |
| Checkout, discounts, VAT, voids, returns, receipts | Implemented with screens |
| Card payments | Manual confirmation and reconciliation; no terminal integration (provider acceptance unresolved) |
| Inventory, suppliers, lots, recalls | Implemented with screens |
| Members, limits, licences, POPIA export/erase | Implemented with screens |
| Shifts, cash movements, Z-report, reports, CSV | Implemented with screens |
| Auth | Password change, TOTP MFA, lockout with screens; no invites or email recovery |
| Audit, backup | Hash chain and manual backup |
| Offline mode | Online-only fail-closed |
| Leafly, receipt email, photo generation | Pending providers and credentials |
| Production release and compliance gates | Pending |

## Release sequence

1. Review threat model, authentication/session lifecycle, tenant isolation and independent security testing; migrate to an appropriate production database with RLS and schema migrations.
2. Set up managed secrets, TLS, backup/restore drills, observability, rate limits, disaster recovery and staging; conduct load and device/browser tests.
3. Establish the intended lawful operating model through qualified advisers. Implement required controls: licensing records, lot-level stock ledger and expiry, policy-based member verification and purchase limits, privacy notice/retention/data requests, transaction exports.
4. Connect an approved payment processor, receipt provider and any authorized catalog service; verify reconciliation and failure behavior.
5. Design offline semantics explicitly: registered devices, encrypted local storage, acknowledgement and idempotency contracts, conflict resolution, current permission/eligibility evaluation, audit and manual exception review. Until validated, keep offline selling disabled.
6. Complete UX and accessibility review, printer testing, install/onboarding workflow, end-to-end acceptance, and pilot sign-off before real use.

## Automated validation

`npm test` runs API integration tests against in-memory databases: `tests/core.test.mjs` (access, tenancy, checkout, shifts) and `tests/flows.test.mjs` (card states, returns, lots, limits, reports, audit, MFA).
