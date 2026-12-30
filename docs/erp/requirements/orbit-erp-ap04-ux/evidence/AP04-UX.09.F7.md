# AP04-UX.09.F7 — Local integration candidate

The initial upstream head was `c78969b474df839c78250dce86e33e4c1fb0ff2e`.
Upstream advanced during the acceptance run to
`90259350eab8c19bc9e03962a6f44564d49e477f`. The latter includes the
Packtisch beta pilot, piece shipment registration, staging Compose and
Desktop release metadata. The update was integrated in the AP04-UX
worktree at `e3d5441f`. The earlier incomplete broad test run does not
count towards the updated candidate.

The merge reconciled the internal OpenAPI document by comparing base,
shipping and Packtisch values, and regenerated the TypeScript API client
from the merged document. Both tracked public v1 documents are byte-identical
to `90259350`. Regenerating them from the integrated runtime produced
identical paths, components and security sections. The upstream range
contains no Prisma migration changes. The five AP04-UX migration SQL files
and their order also match the previously rehearsed upgrade.

| Parallel area | Integration evidence |
| --- | --- |
| Packtisch | Main's pilot and route registration were merged. The Desktop v1 shipment projection still uses the scoped contract fields. |
| Commerce | The versioned connector contract remains byte-identical. AP06.09 workspace reference `8d621953` was inspected without modifying its checkout. |
| Sales workflows | AP08-WF.04 reference `424e930e` and transport release and validation references `f672ba83` and `00ea4d80` were checked. Shipping uses the existing workflow actions and evidence. |
| Orbit Studio and ODS | The active Sales layout branches were checked from `0414f715` through `15059639`. The local merge includes upstream's ODS accessibility test update. |

A local rollback artifact for the updated baseline was prepared at
`177723e623fbe05328fd461528f2959851d87c8a`, tagged locally as
`ap04-ux/rollback-pack-pilot`. Its parents are the previously accepted
reader at `bd35397b` and the current Packtisch main at `90259350`.
The original data rehearsal remains in [F4](AP04-UX.09.F4.md).
The updated artifact passed 20 native Desktop authorization, order
revision, shipment and Commerce tests on the migrated test schema.
The current production-built candidate also replayed its native mixed
freight invoice and correction through the updated artifact. It returned
identical PDF, XML and correction context hashes from the same data.


## Release recommendation

**GO for integration on main after the required approval.** The
checked remote main tip is still `90259350eab8c19bc9e03962a6f44564d49e477f`.
The local production build at `68630a34` includes the Studio picker fix.
The source delta from the native acceptance build is confined to that
picker and test support. The migration SQL, production backend, Desktop
and Commerce contracts are unchanged. The isolated backup rehearsal and
65 ODS release cases passed, as did the targeted Chromium and WebKit
regressions. The standard Chromium matrix recorded 144 passes,
501 skips and 0 failures.

See the [release procedure](../architecture-and-release.md) for pilot
activation, migration and the compatible rollback path.
