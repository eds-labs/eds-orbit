# AP02.9 — Integration and local acceptance

The [local acceptance report](ap02-final-review.md) records the current verification state. The [four-layer matrix](ap02-status-matrix.md) tracks all manifest IDs. The [progress file](ap02-progress.md) is the session handover entry point.

The isolated AP01.7b upgrade covers representative manufacturer, partner, CRM and historical Sales references. AP02 does not yet have a complete supplier-order-to-receipt E2E scenario. This leaves acceptance of partial receipts, over-receipt races, supplier returns, replacements and accounting handoff open.

ERP MCP tooling continues to use the registered module/auth and tool policy boundaries. AP02 changes are exposed through the owning HTTP/UI surfaces. No partner PII, price mutations, import execution or purchasing write capabilities were added to the tool registry. Existing contract, authorization and architecture checks are included in the repository gates.

## Later integration and rollout

1. Recheck Main ancestry and migration checksums. Compare AP01 article, variant, unit and localized content contracts against the proposed revision.
2. Review the four-layer matrix, source and right-denial tests, and regenerate API contracts at the candidate revision. Reproduce the synthetic upgrade and browser fixture. Release only the approved slice after open gates for that slice pass.
3. Before any production-compatible deployment, obtain a separately approved backup and tested restore. Record the deployed schema and grants and coordinate application cutover. Use additive schema first with matching workers and API ready to start. Do not mix the legacy manufacturer writer with CRM-audience writes.
4. Purchasing activation requires installation, separate entitlement, organization activation and selected project activation. Verify the intended role matrix and negative paths before enabling new writes.
5. For recovery, disable the affected write surface and retain identity, condition snapshots, source rows and draft history. Prefer a forward fix. Restore the verified snapshot only under the approved recovery plan, including reconciliation of subsequent writes.
