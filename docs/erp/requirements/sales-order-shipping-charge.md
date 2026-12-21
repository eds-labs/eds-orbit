# Sales order shipping charge

An active non-pickup shipping method with a positive base price adds a
server-calculated net charge to a Sales order in the same currency. The
draft shows shipping net and VAT and includes both in the totals. A zero
or unset base price, pickup, or a cleared selection adds no charge.

The order's tax jurisdiction and valuation date determine the configured
shipping tax class rate. With no shipping tax class, Orbit uses the
uniform order-line rate. Missing or mixed VAT without a configured
shipping class requires review. Currency mismatches and invalid currency
precision require a correction before the charge can be saved.

Saving records the fee and VAT evidence in the versioned order draft.
The release checks the charge again before accepting the approval hash.
On release the fee becomes a separately named, non-stock commercial
position. It follows the existing delivery and invoice allocation flow
and has no inventory reservation. The calculation uses the method's
base price, independently of operational parcel tariffs and carrier
booking costs. Existing released documents retain their stored amounts.

The line-totals API accepts optional order shipping context and returns
the shipping breakdown separately from the editable merchandise lines.
Draft and release responses expose the breakdown under `amounts.shipping`.
Existing drafts acquire the charge when saved. There is no schema migration.

For a future rollback after production use, keep the charged-draft snapshot
reader in the rollback build. Older strict readers cannot load drafts
containing the new field. Preserve already released shipping positions.
