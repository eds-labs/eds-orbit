# ERP rollout roadmap

The [requirements catalog](requirements/README.md) tracks work-package scope
and requirement-level implementation evidence. This roadmap records rollout
milestones for the Sales, Inventory, Dispatch, Finance and Commerce workflows.

| Milestone | Status and next gate |
| --- | --- |
| AP08-WF.01–08 | The [internal acceptance matrix](requirements/ap08-wf10-erp-acceptance.md) records the Sales-to-dispatch scenarios and the isolated Finance and document-output boundaries. |
| AP08-WF.10.1 | [Dispatch operations](requirements/ap08-wf10-1-dispatch-operations.md) provides project-scoped redistribution, durable batches and workflow continuation. |
| AP08-WF.10.2 | [Release acceptance](requirements/ap08-wf10-2-release-acceptance.md) records isolated concurrency, restart, browser, permissions, migration and restore checks. |
| AP08-WF.10.3 | The [live EDS-Labs DEMO pilot](requirements/ap08-wf10-3-eds-labs-pilot-extension.md) was closed on 2026-12-28. Tested triggers include reservation release, quantity reduction and cancellation. The evidence also covers partial and remaining deliveries, mixed batch and retry, and document output. |
| Activation in business projects | Awaiting explicit project-specific approval. Review the [activation proposal](requirements/ap08-wf10-3-production-activation.md). WF.05 stays in review pending its own approval. |
| AP06.00–06 | [Architecture and Orbit implementation](requirements/orbit-erp-ap06/AP06.00.md#repository-status) integrated into main with all Commerce flags off. [Integration and verification](requirements/orbit-erp-ap06/AP06.06.md#main-integration-and-release-boundary). |
| AP06 Studio and operator acceptance | Finish configurable stock columns and filters, channel-wide reservation and conflict filtering, and the edited, published, restored and permission-loss layout matrix. [AP06.06 UI acceptance](requirements/orbit-erp-ap06/AP06.06.md#local-acceptance-and-handoff). |
| AP06.07, AP08.38 and AP08.39 | [Generic order import and native reservation handoff](requirements/orbit-erp-ap06/AP06.07.md) are available for isolated local acceptance. Pilot channels retain manual WF.05 release. |
| AP06.08 | [Order follow-up](requirements/orbit-erp-ap06/AP06.08.md) is available as a local candidate. Studio publication, connector acceptance and native operational sign-off remain open. |
| AP06.09–12 and AP08-WF.09 | Integrated workflows and connector pilot have separate acceptance. The pilot must verify platform counter identity, publication and closure evidence, reconciliation and representative load. [AP06 follow-up packages](requirements/orbit-erp-ap06/AP06.00.md#synchronization-and-remaining-packages). |
| Desktop Packtisch and Print Agent | Device execution and physical printing follow the desktop roadmap. [ADR 0032](../adr/0032-warehouse-execution-boundary.md) |
| Live carrier services | Each live carrier requires its own provider and billing acceptance. |
