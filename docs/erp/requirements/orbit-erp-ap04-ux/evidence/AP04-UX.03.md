# AP04-UX.03 — Versioned shipping price profiles

Based on main `4064729d` and locally accepted AP04-UX.02 `71c73443`.
The Logistics Settings API now creates profiles for customer charges or internal
estimates. Each method and purpose can use a project binding and explicit
channel bindings. The list returns configured Finance currencies. Channel
bindings require the existing Commerce scope. The tariff engine still reads
existing method rules and existing shipment snapshots.

Profiles have a versioned draft and immutable publications. Each publication
uses the existing rule revisions and copies the referenced zone versions. By
effective time, the most recent started publication controls. An expired or
disabled publication closes its interval. An upcoming revision leaves the
current price effective. The legacy resolver filters by start time before
selecting the latest method rule and preserves the no-revival rule.

`202612300011_shipping_price_profiles` adds three scoped tables and an
exclusive method-or-profile owner on rule revisions. Existing rules need no
backfill. The migration and the standard deployment grant script both retain
the immutable revision boundary and FORCE RLS. Retain the additive schema
on rollback. No legacy record or accepted tariff snapshot is recalculated.

Verification passed in the isolated worktree database for draft replay,
owner-only access, cross-project denial, binding, publication,
future selection at the exact boundary, zone revision retention and legacy
tariff evaluation. The focused run passed 12 tests in three files.
The published Commerce and Desktop v1 artifacts remain unchanged.
