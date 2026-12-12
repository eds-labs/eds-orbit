<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## ERP workspaces

For ERP views explicitly designated as Studio-enabled, follow the
[ERP Studio integration standard](../../docs/erp/requirements/orbit-studio-07-integration-guide.md).
Keep the owning native draft and permissions outside Studio layouts. Use
versioned registry keys and test quick/full transitions in the product shell.

## Dashboard widgets

Keep domain reads and computations in their owning modules. Register
each widget in the shared Studio Widget Registry and contribute its
renderer in the module manifest. Follow the
[Studio dashboard guide](../../docs/ORBIT_STUDIO.md#studio-09-dashboards)
for sizes, filters, provenance, scope, refresh and synthetic preview.
