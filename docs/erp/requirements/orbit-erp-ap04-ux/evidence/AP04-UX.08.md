# AP04-UX.08 — Shipping workspace and Orbit Studio

The checked base is `origin/main` at
`c78969b474df839c78250dce86e33e4c1fb0ff2e`. Local merge
`a92424ac` integrates the AP PACK.04 checkpoint after AP04-UX.07
`14f5e1ba`. The Desktop station projection keeps the upstream optional
piece associations and the existing method fields. The generated public
Commerce and Desktop specifications match the refreshed main contracts
semantically. The four targeted Sales, Logistics and Packtisch suites
passed 28 tests after the merge.

Shipping contains a dashboard, shipments and a single settings group.
Existing settings URLs and favorite identifiers still select their
original screens. Sender profiles and shipping classes have dedicated
entries. The owner-only cost profile editor opens stored drafts,
supports grouped rule effects and the existing conditions, publishes
dated revisions, and assigns the resulting profile by method and channel.
The dashboard opens the protected operational cost report and can filter
by method, carrier, channel and order. The invoice freight total is shown
at order scope.

The list screens reuse embedded Orbit Studio tables and project-wide
profile resolution. The profile detail uses a registered Studio form
layout and existing personalization and restoration tools. Native
mutation fields, required validation and permissions remain in the
business editor and the owning Logistics API. Changing a Studio layout
cannot supply values, issue a tariff publication or bypass project
scope. The default layouts work when the Studio table flag is off.
Shipment settings use the existing ODS foreground token for table
headers in the workspace.

There is no database migration. The internal report adds shipment and
order references for the labels. The Sales permission still controls
exposure of order references and customer freight. The browser test
covers creating, publishing, assigning and reopening a parcel-rate
profile, including keyboard interaction on a mobile viewport and scoped
Axe contrast checks in the light and dark themes. Chromium and WebKit
passed the tariff scenario. Chromium also passed the bilingual shipping
navigation, restricted viewer and Studio publish/restore scenarios. The
Studio-off variant is exercised separately in the overall acceptance.

The 21 focused API, navigation and Studio tests and the production build
passed. TypeScript, repository lint and a targeted ODS token check passed.
The design report keeps the six existing advisory findings from the base.
