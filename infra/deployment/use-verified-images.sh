#!/bin/sh
# Promote separately built images only for the operator-approved source and schema.
# This deployment adapter is outside the runtime Docker COPY inputs. Main remains
# trusted code; this guard prevents accidental stale-image deployment, not sabotage.
set -eu
cd "$(dirname "$0")/../.."
# The manifest is public release metadata, pinned independently in Coolify.
: "${ORBIT_APPROVED_IMAGE_MANIFEST_SHA256:?approved image manifest digest required}"
manifest=infra/deployment/prebuilt-images.env
[ "$(sha256sum "$manifest" | cut -d ' ' -f1)" = "$ORBIT_APPROVED_IMAGE_MANIFEST_SHA256" ]
. "./$manifest"
export ORBIT_APPROVED_SCHEMA_SHA256
: "${ORBIT_APPROVED_SOURCE_SHA256:?approved source digest required}"
: "${ORBIT_APPROVED_RUNNER_IMAGE_ID:?approved runner image ID required}"
: "${ORBIT_APPROVED_BACKUP_IMAGE_ID:?approved backup image ID required}"
: "${ORBIT_PREBUILT_TAG:?prebuilt image tag required}"
# Coolify removes .git. Hash actual file contents, including added files, instead.
actual=$(find apps packages scripts infra/Dockerfile infra/backup package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json patches .dockerignore -type f -exec sha256sum {} + | LC_ALL=C sort | sha256sum | cut -d ' ' -f1)
if [ "$actual" != "$ORBIT_APPROVED_SOURCE_SHA256" ]; then
  echo 'Source differs from the approved prebuilt images; rebuild off-host before deployment.' >&2
  exit 1
fi
sh scripts/check-pve-schema.sh
[ "$(docker image inspect "eds-orbit:$ORBIT_PREBUILT_TAG" --format '{{.Id}}')" = "$ORBIT_APPROVED_RUNNER_IMAGE_ID" ]
[ "$(docker image inspect "eds-orbit-backup:$ORBIT_PREBUILT_TAG" --format '{{.Id}}')" = "$ORBIT_APPROVED_BACKUP_IMAGE_ID" ]
[ "$(docker image inspect "eds-orbit:$ORBIT_PREBUILT_TAG" --format '{{.Architecture}}')" = amd64 ]
[ "$(docker image inspect "eds-orbit-backup:$ORBIT_PREBUILT_TAG" --format '{{.Architecture}}')" = amd64 ]
docker tag "eds-orbit:$ORBIT_PREBUILT_TAG" eds-orbit:pve-production
docker tag "eds-orbit-backup:$ORBIT_PREBUILT_TAG" eds-orbit-backup:pve-production
echo 'Approved prebuilt application and backup images verified and promoted'
