# Project company data

In the settings center, select a project and open **Profile → Company data** (`/manage/p/:projectId/profile/company-data`). The profile can hold the legal company name and form, business and separate billing addresses, tax and registration identifiers, and up to ten bank accounts. Each account uses an IBAN or a local account number. A project can mark one account as its default. Empty fields and an empty profile are valid.

Only project owners, including organization owners acting as project owners, can read or change the profile. The server applies the same check to the overview and the editor. The overview masks tax identifiers, account numbers, routing codes and BICs. The owner sees the full values after opening the editor. Company data is accessed through browser session routes and is outside the project's generic configuration, exports, agent and MCP tools.

## Session API

Base path: `/api/management/projects/:projectId/company-data`.

- `GET` returns `{ version, profile }` with masked identifiers.
- `GET ?view=edit` returns `{ version, profile }` with full values. Both reads are `Cache-Control: no-store`.
- `PUT` takes `{ version, profile }` using the fields in [the shared schema](../packages/schemas/src/project-company-data.ts) and returns a masked view. Use the version returned by the editor. A stale version returns `409 COMPANY_DATA_CONFLICT`. An empty profile clears the saved values and retains the concurrency version. An untouched project returns `{ "version": 0, "profile": null }`.

A successful change writes an audit event in the same transaction, recording the actor, project, timestamp, version and changed field names. The audit does not contain field values. The whole profile is encrypted with AES-256-GCM using a project-specific key derived from the installation's `CREDENTIAL_KEY`. Preserve that key with the standard encrypted backup and recovery procedure. The migration does not introduce a new environment variable.

## Migration and recovery

Migration `202611290001_project_company_data` is additive and needs no backfill. The new table has a composite project key, `FORCE ROW LEVEL SECURITY` and restricted `orbit_app` grants. The previous application can run against the expanded schema. A later, separately approved release must migrate and grant before starting the new application. Follow the [Coolify schema approval procedure](deployment/COOLIFY.md). If the application needs to be rolled back, revert the app and keep the encrypted table and its key. Dropping the table would discard saved profiles.
