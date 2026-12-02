#!/usr/bin/env bash
set -euo pipefail

# Deploys sitelenz-staging-api on the shared VM. Installed as
# /opt/apps/sitelenz-staging/deploy.sh and run either:
#   - by .github/workflows/deploy-staging.yml over SSH, which exports
#     IMAGE_OWNER/REPO_NAME/IMAGE_TAG/GHCR_USER/GHCR_TOKEN, or
#   - by hand for a rollback, with the three image variables unset: they come
#     from image.env (edit IMAGE_TAG there), and GHCR_USER/GHCR_TOKEN must
#     still be passed. Credentials are never read from a file on disk.
cd "$(dirname "${BASH_SOURCE[0]}")"

ENV_FILE="/opt/apps/sitelenz-staging/.env"
HEALTH_URL="http://127.0.0.1:3007/health"
CONTAINER="sitelenz-staging-api"

if [ -f image.env ] && [ -z "${IMAGE_OWNER:-}" ] && [ -z "${REPO_NAME:-}" ] && [ -z "${IMAGE_TAG:-}" ]; then
  echo "==> No IMAGE_OWNER/REPO_NAME/IMAGE_TAG in the environment - sourcing image.env"
  set -a
  # shellcheck disable=SC1091
  source image.env
  set +a
fi

: "${IMAGE_OWNER:?IMAGE_OWNER is required}"
: "${REPO_NAME:?REPO_NAME is required}"
: "${IMAGE_TAG:?IMAGE_TAG is required}"
: "${GHCR_USER:?GHCR_USER is required}"
: "${GHCR_TOKEN:?GHCR_TOKEN is required}"

export IMAGE_OWNER REPO_NAME IMAGE_TAG

# This script runs staging images only, never production's.
if [ "$REPO_NAME" != sitelenz-staging ] || [[ "$IMAGE_TAG" != staging-* ]]; then
  echo "!! ${REPO_NAME}:${IMAGE_TAG} is not a staging image - aborting" >&2
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then
  echo "!! ${ENV_FILE} is missing - aborting (see staging/README.md)" >&2
  exit 1
fi

API_IMAGE="ghcr.io/${IMAGE_OWNER}/${REPO_NAME}-api:${IMAGE_TAG}"
MIGRATOR_IMAGE="ghcr.io/${IMAGE_OWNER}/${REPO_NAME}-migrator:${IMAGE_TAG}"

# A Docker config of this run's own: logging in and out here never touches the
# credentials a production deploy may be using at the same moment.
docker_config="$(mktemp -d)"
image_env_tmp=""
cleanup() {
  rm -rf "$docker_config"
  if [ -n "$image_env_tmp" ]; then rm -f "$image_env_tmp"; fi
}
trap cleanup EXIT

echo "==> Logging in to ghcr.io as ${GHCR_USER}"
echo "$GHCR_TOKEN" | docker --config "$docker_config" login ghcr.io -u "$GHCR_USER" --password-stdin

for image in "$API_IMAGE" "$MIGRATOR_IMAGE"; do
  echo "==> Pulling ${image}"
  if ! docker --config "$docker_config" pull "$image"; then
    echo "!! Failed to pull ${image} - logging out and aborting before touching the running container" >&2
    docker --config "$docker_config" logout ghcr.io
    exit 1
  fi
done

docker --config "$docker_config" logout ghcr.io

echo "==> Both images pulled - running migrations before touching ${CONTAINER}"
if ! docker run --rm --network alpha --env-file "$ENV_FILE" "$MIGRATOR_IMAGE"; then
  echo "!! Migration failed - aborting deploy, ${CONTAINER} left untouched" >&2
  exit 1
fi

echo "==> Migrations applied - recreating ${CONTAINER}"
# Compose reads image.env; the variables exported above override it, so the new
# tag runs while image.env still names the last healthy one.
interpolation=/dev/null
if [ -f image.env ]; then interpolation=image.env; fi
docker compose --env-file "$interpolation" -f compose.yml up -d --force-recreate

echo "==> Waiting for ${HEALTH_URL}"
healthy=false
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1; then
    echo "==> Healthy after ${attempt} attempt(s)"
    healthy=true
    break
  fi
  sleep 2
done

if [ "$healthy" != true ]; then
  echo "!! ${CONTAINER} did not become healthy in time - image.env left unchanged" >&2
  docker logs --tail 100 "$CONTAINER" >&2 || true
  exit 1
fi

# Only reached after a passing health check, so image.env always names a tag
# proven healthy. Written beside the target and renamed into place, so a crash
# mid-write cannot leave a partial file.
echo "==> Health check passed - updating image.env"
image_env_tmp="$(mktemp image.env.XXXXXX)"
cat > "$image_env_tmp" <<EOF
IMAGE_OWNER=${IMAGE_OWNER}
REPO_NAME=${REPO_NAME}
IMAGE_TAG=${IMAGE_TAG}
EOF
chmod 600 "$image_env_tmp"
mv -f "$image_env_tmp" image.env
image_env_tmp=""

# The deploy is healthy and image.env names it: older staging images are no
# longer needed. Only the two repositories this script deploys are listed, the
# tag just deployed is kept, and nothing is forced: an image a container still
# uses is refused by docker and left alone. A failure here never fails the deploy.
for repository in \
  "ghcr.io/${IMAGE_OWNER}/${REPO_NAME}-api" \
  "ghcr.io/${IMAGE_OWNER}/${REPO_NAME}-migrator"; do
  while IFS= read -r tag; do
    if [ -z "$tag" ] || [ "$tag" = "<none>" ] || [ "$tag" = "$IMAGE_TAG" ]; then
      continue
    fi
    echo "==> Removing old image ${repository}:${tag}"
    docker rmi "${repository}:${tag}" || echo "!! Could not remove ${repository}:${tag} - left in place" >&2
  done < <(docker images --format '{{.Tag}}' "$repository" || true)
done

# Dangling images only: nothing tagged, so production's images are not touched.
docker image prune -f || true

echo "==> Deploy complete: ${API_IMAGE}"
