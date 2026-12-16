#!/usr/bin/env bash
#
# Runs ON THE VPS. Called by GitHub Actions over SSH on every deploy, and usable
# by hand for a rollback. Pulls the requested image tag and restarts the stack.
#
# Required environment: IMAGE_REPO, IMAGE_TAG, GHCR_USER.
# The registry token is read from stdin so it never appears in a process list:
#   echo "$TOKEN" | IMAGE_REPO=... IMAGE_TAG=... GHCR_USER=... bash deploy/vps-deploy.sh
#
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/a2matex}"
COMPOSE_FILE="${APP_DIR}/deploy/docker-compose.prod.yaml"
ENV_FILE="${APP_DIR}/.env.production"
DEPLOY_ENV_FILE="${APP_DIR}/.env.deploy"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-120}"
KEEP_IMAGES="${KEEP_IMAGES:-2}"
OPS_AGENT_CONFIG="${OPS_AGENT_CONFIG:-/etc/google-cloud-ops-agent/config.yaml}"

: "${IMAGE_REPO:?IMAGE_REPO is required}"
: "${IMAGE_TAG:?IMAGE_TAG is required}"
: "${GHCR_USER:?GHCR_USER is required}"

log() { printf '\n==> %s\n' "$1"; }

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing ${ENV_FILE}. Create it from .env.production.example first." >&2
  exit 1
fi
if grep -q 'CHANGE_ME' "$ENV_FILE"; then
  echo "${ENV_FILE} still contains CHANGE_ME placeholders." >&2
  exit 1
fi

GHCR_TOKEN="$(cat)"
if [ -z "$GHCR_TOKEN" ]; then
  echo "No registry token received on stdin." >&2
  exit 1
fi

compose() {
  docker compose --env-file "$ENV_FILE" --env-file "$DEPLOY_ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

cd "$APP_DIR"

# Remember what is currently pinned so a failed migration can restore the pin.
PREVIOUS_REPO="$(grep -E '^IMAGE_REPO=' "$DEPLOY_ENV_FILE" 2>/dev/null | cut -d= -f2- || true)"
PREVIOUS_TAG="$(grep -E '^IMAGE_TAG=' "$DEPLOY_ENV_FILE" 2>/dev/null | cut -d= -f2- || true)"
PREVIOUS_REPO="${PREVIOUS_REPO:-$IMAGE_REPO}"; PREVIOUS_TAG="${PREVIOUS_TAG:-$IMAGE_TAG}"

log "Pinning image ${IMAGE_REPO}:${IMAGE_TAG}"
printf 'IMAGE_REPO=%s\nIMAGE_TAG=%s\n' "$IMAGE_REPO" "$IMAGE_TAG" > "$DEPLOY_ENV_FILE"

log "Logging in to ghcr.io"
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null

log "Pulling images"
compose pull --quiet

# Kafka goes BEFORE the migration, not after. Both steps below exit on failure and leave
# the previous stack serving, which is the right protection - but only while the schema is
# still the one that stack was built for. A migration that changes a constraint the old app
# depends on turns that protection into an open-ended outage, because the old app keeps
# answering against a schema it cannot use. Running the failure-prone steps first means a
# broker problem stops the deploy with nothing changed at all.
log "Starting Kafka broker"
if ! compose up -d kafka; then
  echo "Kafka broker failed to start. The previous stack is still running; nothing was replaced." >&2
  printf 'IMAGE_REPO=%s\nIMAGE_TAG=%s\n' "$PREVIOUS_REPO" "$PREVIOUS_TAG" > "$DEPLOY_ENV_FILE"
  docker logout ghcr.io >/dev/null 2>&1 || true
  exit 1
fi

log "Provisioning Kafka topics"
if ! compose run --rm kafka-init < /dev/null; then
  echo "Kafka topic provisioning failed. The previous stack is still running; nothing was replaced." >&2
  printf 'IMAGE_REPO=%s\nIMAGE_TAG=%s\n' "$PREVIOUS_REPO" "$PREVIOUS_TAG" > "$DEPLOY_ENV_FILE"
  docker logout ghcr.io >/dev/null 2>&1 || true
  exit 1
fi

# Migrations run last before the swap, so the gap between "schema changed" and "new app
# serving" is only the `up -d` below. If this fails the old app and Caddy keep serving on
# the unchanged schema; `up` would otherwise remove the old app container while waiting on
# the migrate dependency.
log "Applying database migrations"
if ! compose run --rm migrate < /dev/null; then
  echo "Migration failed. The previous app version is still running; nothing was replaced." >&2
  printf 'IMAGE_REPO=%s\nIMAGE_TAG=%s\n' "$PREVIOUS_REPO" "$PREVIOUS_TAG" > "$DEPLOY_ENV_FILE"
  docker logout ghcr.io >/dev/null 2>&1 || true
  exit 1
fi

log "Starting stack"
compose up -d --remove-orphans

docker logout ghcr.io >/dev/null 2>&1 || true

# All long-running processes come from the same image and must be healthy before
# the deploy counts as done. They share one deadline.
# Kafka goes first so a broker problem surfaces immediately instead of after the
# other three have each burned through the shared deadline.
log "Waiting for Kafka, the API, cron, and consumer services to report healthy"
deadline=$(( $(date +%s) + HEALTH_TIMEOUT ))
for container in a2matex-kafka a2matex-app a2matex-cron a2matex-consumer; do
  while :; do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$container" 2>/dev/null || echo missing)"
    if [ "$status" = "healthy" ]; then
      log "${container} is healthy"
      break
    fi
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "${container} did not become healthy within ${HEALTH_TIMEOUT}s (status: ${status})." >&2
      compose ps
      docker logs --tail 50 a2matex-migrate 2>&1 || true
      docker logs --tail 50 "$container" 2>&1 || true
      exit 1
    fi
    sleep 3
  done
done

# The Ops Agent tails the API container's JSON log by absolute path, and Compose
# gives the container a new id whenever it is recreated, which silently stops
# collection. Rebuild the receiver path from the template and restart the agent
# only when the path actually changed. Skipped when the agent is not installed,
# and never allowed to fail a deploy that already succeeded.
if [ -d /etc/google-cloud-ops-agent ]; then
  log "Refreshing Ops Agent log path"
  {
    rendered="$(mktemp)"
    log_path="$(docker inspect --format '{{.LogPath}}' a2matex-app)"
    sed "s|^\( *- \).*CONTAINER_ID.*|\1${log_path}|" \
      "${APP_DIR}/deploy/google-cloud-ops-agent.yaml" >"$rendered"
    if ! sudo -n cmp -s "$rendered" "$OPS_AGENT_CONFIG"; then
      sudo -n cp "$rendered" "$OPS_AGENT_CONFIG"
      sudo -n systemctl restart google-cloud-ops-agent
    fi
    rm -f "$rendered"
  } || true
fi

log "Removing superseded images"
# `docker image prune` only drops untagged layers, but every deploy leaves a
# fully tagged ${IMAGE_REPO}:sha-* behind, which filled the disk. Keep the tag
# just deployed plus the newest KEEP_IMAGES builds so a rollback pull stays
# cheap. Cleanup must never fail a deploy that already succeeded.
{
  docker images "$IMAGE_REPO" --format '{{.CreatedAt}}\t{{.Repository}}:{{.Tag}}' \
    | sort -r | cut -f2 \
    | grep -v ':<none>$' | grep -vxF "${IMAGE_REPO}:${IMAGE_TAG}" \
    | tail -n +"$((KEEP_IMAGES + 1))" \
    | xargs -r -n1 docker image rm
  docker image prune -f
} >/dev/null 2>&1 || true

log "Deployed ${IMAGE_REPO}:${IMAGE_TAG}"
compose ps
