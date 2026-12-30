# AP04-UX.09.F1 — Local test service recovery

The AP04-UX worktree started clean at `bd35397b`. The remote `main` was
`c78969b474df839c78250dce86e33e4c1fb0ff2e`, which is already included by
`a92424ac`. The existing AP04-UX.01 acceptance in the roadmap documents
145 distinct PostgreSQL and API tests, 27 focused checks and eight browser
checks. Its accepted source is `221bef62`.

## Incident evidence and containment

- The existing AP04.12 PostgreSQL process exited with status 1 and no OOM
  indication. Its data mount was a 1,250 MiB tmpfs. Startup redo completed
  before PostgreSQL reported `No space left on device` when creating
  `pg_wal/xlogtemp`. The original service and its Redis container were
  preserved in their stopped states.
- Separately, Docker Desktop had logged a host storage write failure. The
  engine socket and VM were absent while stale app processes held loopback
  ports. By this run the host had 13 GiB available and 24 GiB physical RAM.
  A graceful termination was attempted under the host-wide lock. The lone
  remaining stale Desktop process was terminated after verifying that its
  VM was stopped, and Docker Desktop was relaunched. Engine 29.1.3 became
  reachable. Docker reported a VM memory allocation of approximately 8 GiB.
- After startup, the earlier AP04-UX disposable containers and their
  labels were absent. Five pre-existing containers and eight volumes were
  inventoried. Paperless services restarted with Docker and were preserved.
  The shared AP04.12 containers, shared volumes and pre-existing images
  were kept. Docker reported 9.826 GB in images, 11.54 GB in local volumes
  and 874.5 MB in build cache. Cleanup was scoped to the AP04-UX fixture.

## New isolated fixture

PostgreSQL 17 with pgvector 0.8.6 and Redis 7.4.7 run in disposable labelled
containers `orbit-ap04-ux-09-postgres` and `orbit-ap04-ux-09-redis`. The
worktree owns the host-wide Docker lock during setup, execution and teardown.
It uses loopback ports 55432 and 56379 after checking that those ports and
all Orbit services are idle. The AP04.12 port mappings are separate.
PostgreSQL uses a 4 GiB tmpfs with 192 MB max WAL and a 90-second checkpoint
interval. Redis uses a separate 128 MiB memory-backed mount without disk
persistence. The app uses the derived worktree test database and queue scope,
synthetic credentials and external writes disabled. All test images were
already present. Broad checks run sequentially.

`node scripts/test-db-for-worktree.ts` applied the full local migration and
least-privilege grants and verified isolation with actual database roles.
PostgreSQL used approximately 106 MiB after initialization. The existing
shipping-master PostgreSQL suite passed both tests. Local logs are under
`.runtime/ap04-ux/`. The overall release exercise and final cleanup are
recorded separately in AP04-UX.09.F.


## Final host capacity and teardown

The initial acceptance used the dedicated AP04-UX PostgreSQL and Redis
pair for all three repository shards and subsequent native regression
checks. The PostgreSQL data filesystem stayed below 1 GiB of its 4 GiB
allocation. No WAL-space failure occurred in either dedicated fixture.

Later, macOS free space fell below 2 GiB and swap allocation grew from
12 GiB to 14 GiB. The browser pipeline was stopped and its two labelled
services removed. A sequential restart on a clean disposable database
completed both shipping operation browser cases. The free-space guard
then stopped the WebKit Studio rerun at approximately 840 MiB available.
The guard shut down the owned browser processes and removed the labelled
PostgreSQL and Redis containers and synthetic credentials. The earlier
AP04.12 definitions, the running Paperless services, and the pre-existing
Docker images and volumes were preserved.

## Capacity recovery and isolated follow-up

At the next run macOS had reclaimed its own swap. Available host storage
was approximately 9.9 GiB at startup. The follow-up ran sequentially
with a 2 GiB free-space guard, against a fresh copy of the isolated
PostgreSQL and Redis fixture. Browser baseline, restore and broad browser
fixtures used distinct databases in the disposable cluster. Node used a
larger per-process heap for the sequential production build and TypeScript
checks after the 4 GiB limit was reached.

The full follow-up finished above the guard, with 7.1 GiB available after
the teardown. The labelled PostgreSQL and Redis containers and ODS browser
container were removed. The test label checks found zero remaining Docker
containers, volumes or images. The eight pre-existing volumes and seven
images were retained. Paperless remained healthy and the earlier AP04.12
containers stayed stopped. The detached main baseline checkout was removed
after recording its browser comparison.
