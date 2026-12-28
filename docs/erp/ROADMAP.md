# ERP rollout roadmap

The [requirements catalog](requirements/README.md) tracks work-package scope
and requirement-level implementation evidence. This roadmap records rollout
milestones for the internal Sales, Inventory, Dispatch and Finance workflows.

| Milestone | Status and next gate |
| --- | --- |
| AP08-WF.01–08 | The [internal acceptance matrix](requirements/ap08-wf10-erp-acceptance.md) records the Sales-to-dispatch scenarios and the isolated Finance and document-output boundaries. |
| AP08-WF.10.1 | [Dispatch operations](requirements/ap08-wf10-1-dispatch-operations.md) provides project-scoped redistribution, durable batches and workflow continuation. |
| AP08-WF.10.2 | [Release acceptance](requirements/ap08-wf10-2-release-acceptance.md) records isolated concurrency, restart, browser, permissions, migration and restore checks. |
| AP08-WF.10.3 | The [live EDS-Labs DEMO pilot](requirements/ap08-wf10-3-eds-labs-pilot-extension.md) was closed on 2026-12-28. Tested triggers include reservation release, quantity reduction and cancellation. The evidence also covers partial and remaining deliveries, mixed batch and retry, and document output. |
| Activation in business projects | Awaiting explicit project-specific approval. Review the [activation proposal](requirements/ap08-wf10-3-production-activation.md). WF.05 stays in review pending its own approval. |
| AP08-WF.09 and AP06 | Commerce workflows and their end-to-end acceptance depend on the AP06 Connect interfaces. |
| Desktop Packtisch and Print Agent | Device execution and physical printing follow the desktop roadmap. [ADR 0032](../adr/0032-warehouse-execution-boundary.md) |
| Live carrier services | Each live carrier requires its own provider and billing acceptance. |
