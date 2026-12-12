#!/usr/bin/env bash
set -euo pipefail

# Deterministic VPS release & automatic rollback runner for Open Canvas Cloud.

TARGET_IMAGE=""
TARGET_VISION_IMAGE=""
GHCR_USER=""
ENV_FILE="/opt/open-canvas/.env.cloud"
COMPOSE_FILE=""
STATE_FILE=""
LOCK_FILE=""
HEALTH_TIMEOUT=60
HEALTH_INTERVAL=2
SKIP_EXTERNAL_HEALTH=0

CREATED_DOCKER_CONFIG=""
CREATED_LOCK_DIR=""

cleanup() {
  if [[ -n "$CREATED_DOCKER_CONFIG" && -d "$CREATED_DOCKER_CONFIG" ]]; then
    rm -rf "$CREATED_DOCKER_CONFIG" || true
  fi
  if [[ -n "$CREATED_LOCK_DIR" && -d "$CREATED_LOCK_DIR" ]]; then
    rmdir "$CREATED_LOCK_DIR" 2>/dev/null || true
  fi
}
trap cleanup EXIT

usage() {
  cat <<'EOF'
Usage: deploy-release.sh --image <ghcr_image_ref> [options]

Options:
  --image <ref>              Target container image reference (required)
  --vision-image <ref>       Target vision sidecar image reference (optional)
  --ghcr-user <actor>        GHCR username; reads registry token from stdin
  --env-file <path>          Path to .env.cloud (default: /opt/open-canvas/.env.cloud)
  --compose-file <path>      Path to docker-compose.yml (default: <env-dir>/deploy/docker-compose.yml)
  --state-file <path>        Path to .deploy-state (default: <env-dir>/.deploy-state)
  --lock-file <path>         Path to .deploy.lock (default: <env-dir>/.deploy.lock)
  --health-timeout <sec>     Health check timeout in seconds (default: 60)
  --health-interval <sec>    Health check poll interval in seconds (default: 2)
  --skip-external-health     Skip HTTPS /api/health probe via curl
  -h, --help                 Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --image)
      TARGET_IMAGE="${2:-}"
      shift 2
      ;;
    --vision-image)
      TARGET_VISION_IMAGE="${2:-}"
      shift 2
      ;;
    --ghcr-user)
      GHCR_USER="${2:-}"
      shift 2
      ;;
    --env-file)
      ENV_FILE="${2:-}"
      shift 2
      ;;
    --compose-file)
      COMPOSE_FILE="${2:-}"
      shift 2
      ;;
    --state-file)
      STATE_FILE="${2:-}"
      shift 2
      ;;
    --lock-file)
      LOCK_FILE="${2:-}"
      shift 2
      ;;
    --health-timeout)
      HEALTH_TIMEOUT="${2:-}"
      shift 2
      ;;
    --health-interval)
      HEALTH_INTERVAL="${2:-}"
      shift 2
      ;;
    --skip-external-health)
      SKIP_EXTERNAL_HEALTH=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -z "$TARGET_IMAGE" ]]; then
  echo "ERROR: --image is required." >&2
  usage >&2
  exit 1
fi

if ! [[ "$HEALTH_TIMEOUT" =~ ^[0-9]+$ ]] || [[ "$HEALTH_TIMEOUT" -le 0 ]]; then
  echo "ERROR: --health-timeout must be a positive integer." >&2
  exit 1
fi

if ! [[ "$HEALTH_INTERVAL" =~ ^[0-9]+$ ]] || [[ "$HEALTH_INTERVAL" -le 0 ]]; then
  echo "ERROR: --health-interval must be a positive integer." >&2
  exit 1
fi

canonicalize_existing_file() {
  local path="$1"
  local dir base
  dir="$(cd "$(dirname "$path")" && pwd -P)"
  base="$(basename "$path")"
  printf '%s/%s\n' "$dir" "$base"
}

canonicalize_path_with_parent() {
  local path="$1"
  local parent dir base
  parent="$(dirname "$path")"
  mkdir -p "$parent"
  dir="$(cd "$parent" && pwd -P)"
  base="$(basename "$path")"
  printf '%s/%s\n' "$dir" "$base"
}

if [[ ! -f "$ENV_FILE" || ! -r "$ENV_FILE" ]]; then
  echo "ERROR: Env file not found or unreadable: $ENV_FILE" >&2
  exit 1
fi

ENV_FILE="$(canonicalize_existing_file "$ENV_FILE")"
ENV_DIR="$(dirname "$ENV_FILE")"

if [[ -z "$COMPOSE_FILE" ]]; then
  if [[ -f "$ENV_DIR/deploy/docker-compose.yml" ]]; then
    COMPOSE_FILE="$ENV_DIR/deploy/docker-compose.yml"
  else
    COMPOSE_FILE="/opt/open-canvas/deploy/docker-compose.yml"
  fi
fi

if [[ ! -f "$COMPOSE_FILE" ]]; then
  echo "ERROR: Compose file not found: $COMPOSE_FILE" >&2
  exit 1
fi
COMPOSE_FILE="$(canonicalize_existing_file "$COMPOSE_FILE")"

if [[ -z "$STATE_FILE" ]]; then
  STATE_FILE="$ENV_DIR/.deploy-state"
else
  STATE_FILE="$(canonicalize_path_with_parent "$STATE_FILE")"
fi

if [[ -z "$LOCK_FILE" ]]; then
  LOCK_FILE="$ENV_DIR/.deploy.lock"
else
  LOCK_FILE="$(canonicalize_path_with_parent "$LOCK_FILE")"
fi

# 1. Acquire exclusive non-blocking deploy lock BEFORE any Docker auth or mutation.
mkdir -p "$(dirname "$LOCK_FILE")"
if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    echo "ERROR: Another deployment already holds lock $LOCK_FILE" >&2
    exit 1
  fi
else
  LOCK_DIR="${LOCK_FILE}.d"
  if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "ERROR: Another deployment already holds lock $LOCK_FILE" >&2
    exit 1
  fi
  CREATED_LOCK_DIR="$LOCK_DIR"
fi

# 2. Safely parse .env.cloud without executing arbitrary shell.
trim_ws() {
  local val="$1"
  val="${val#"${val%%[![:space:]]*}"}"
  val="${val%"${val##*[![:space:]]}"}"
  printf '%s' "$val"
}

ENV_OPEN_CANVAS_DOMAIN=""
ENV_OPEN_CANVAS_PUBLIC_URL=""
ENV_COMPOSE_PROFILES=""
ENV_OPEN_CANVAS_VISION_URL=""
ENV_OPEN_CANVAS_VISION_TOKEN=""
ENV_OPEN_CANVAS_VISION_IMAGE=""
ENV_LITESTREAM_BUCKET=""
ENV_LITESTREAM_ENDPOINT=""
ENV_LITESTREAM_REGION=""
ENV_LITESTREAM_ACCESS_KEY_ID=""
ENV_LITESTREAM_SECRET_ACCESS_KEY=""

while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
  line="${raw_line%$'\r'}"
  trimmed="$(trim_ws "$line")"
  if [[ -z "$trimmed" || "${trimmed:0:1}" == "#" ]]; then
    continue
  fi
  if [[ "$trimmed" == export\ * ]]; then
    trimmed="$(trim_ws "${trimmed#export }")"
  fi
  if [[ "$trimmed" != *=* ]]; then
    continue
  fi

  key="$(trim_ws "${trimmed%%=*}")"
  val="$(trim_ws "${trimmed#*=}")"

  if [[ ${#val} -ge 2 ]]; then
    first_char="${val:0:1}"
    last_char="${val:${#val}-1:1}"
    if [[ ( "$first_char" == '"' && "$last_char" == '"' ) || ( "$first_char" == "'" && "$last_char" == "'" ) ]]; then
      val="${val:1:${#val}-2}"
    fi
  fi

  case "$key" in
    OPEN_CANVAS_DOMAIN) ENV_OPEN_CANVAS_DOMAIN="$val" ;;
    OPEN_CANVAS_PUBLIC_URL) ENV_OPEN_CANVAS_PUBLIC_URL="$val" ;;
    COMPOSE_PROFILES) ENV_COMPOSE_PROFILES="$val" ;;
    OPEN_CANVAS_VISION_URL) ENV_OPEN_CANVAS_VISION_URL="$val" ;;
    OPEN_CANVAS_VISION_TOKEN) ENV_OPEN_CANVAS_VISION_TOKEN="$val" ;;
    OPEN_CANVAS_VISION_IMAGE) ENV_OPEN_CANVAS_VISION_IMAGE="$val" ;;
    LITESTREAM_BUCKET) ENV_LITESTREAM_BUCKET="$val" ;;
    LITESTREAM_ENDPOINT) ENV_LITESTREAM_ENDPOINT="$val" ;;
    LITESTREAM_REGION) ENV_LITESTREAM_REGION="$val" ;;
    LITESTREAM_ACCESS_KEY_ID) ENV_LITESTREAM_ACCESS_KEY_ID="$val" ;;
    LITESTREAM_SECRET_ACCESS_KEY) ENV_LITESTREAM_SECRET_ACCESS_KEY="$val" ;;
  esac
done < "$ENV_FILE"

if [[ -z "$ENV_OPEN_CANVAS_DOMAIN" ]]; then
  echo "ERROR: OPEN_CANVAS_DOMAIN is required in $ENV_FILE" >&2
  exit 1
fi
if [[ -z "$ENV_OPEN_CANVAS_PUBLIC_URL" ]]; then
  echo "ERROR: OPEN_CANVAS_PUBLIC_URL is required in $ENV_FILE" >&2
  exit 1
fi

COMPOSE_PROFILE_ARGS=()
NON_VISION_PROFILE_ARGS=()
NON_VISION_COMPOSE_PROFILES=""
BACKUPS_PROFILE_ACTIVE=0
VISION_PROFILE_ACTIVE=0
if [[ -n "$ENV_COMPOSE_PROFILES" ]]; then
  IFS=',' read -r -a raw_profiles <<< "$ENV_COMPOSE_PROFILES"
  for raw_p in "${raw_profiles[@]}"; do
    p="$(trim_ws "$raw_p")"
    if [[ -n "$p" ]]; then
      COMPOSE_PROFILE_ARGS+=("--profile" "$p")
      if [[ "$p" == "backups" ]]; then
        BACKUPS_PROFILE_ACTIVE=1
      fi
      if [[ "$p" == "vision" ]]; then
        VISION_PROFILE_ACTIVE=1
      else
        NON_VISION_PROFILE_ARGS+=("--profile" "$p")
        if [[ -n "$NON_VISION_COMPOSE_PROFILES" ]]; then
          NON_VISION_COMPOSE_PROFILES="${NON_VISION_COMPOSE_PROFILES},${p}"
        else
          NON_VISION_COMPOSE_PROFILES="$p"
        fi
      fi
    fi
  done
fi

if [[ "$BACKUPS_PROFILE_ACTIVE" -eq 1 ]]; then
  missing_ls=""
  [[ -z "$ENV_LITESTREAM_BUCKET" ]] && missing_ls="$missing_ls LITESTREAM_BUCKET"
  [[ -z "$ENV_LITESTREAM_ENDPOINT" ]] && missing_ls="$missing_ls LITESTREAM_ENDPOINT"
  [[ -z "$ENV_LITESTREAM_REGION" ]] && missing_ls="$missing_ls LITESTREAM_REGION"
  [[ -z "$ENV_LITESTREAM_ACCESS_KEY_ID" ]] && missing_ls="$missing_ls LITESTREAM_ACCESS_KEY_ID"
  [[ -z "$ENV_LITESTREAM_SECRET_ACCESS_KEY" ]] && missing_ls="$missing_ls LITESTREAM_SECRET_ACCESS_KEY"
  if [[ -n "$missing_ls" ]]; then
    echo "ERROR: COMPOSE_PROFILES=backups requires:${missing_ls}" >&2
    exit 1
  fi
fi

if [[ "$VISION_PROFILE_ACTIVE" -eq 1 ]]; then
  missing_vision=""
  [[ -z "$ENV_OPEN_CANVAS_VISION_URL" ]] && missing_vision="$missing_vision OPEN_CANVAS_VISION_URL"
  [[ -z "$ENV_OPEN_CANVAS_VISION_TOKEN" ]] && missing_vision="$missing_vision OPEN_CANVAS_VISION_TOKEN"
  if [[ -n "$missing_vision" ]]; then
    echo "ERROR: COMPOSE_PROFILES=vision requires:${missing_vision}" >&2
    exit 1
  fi
  if [[ -z "$TARGET_VISION_IMAGE" ]]; then
    if [[ -n "$ENV_OPEN_CANVAS_VISION_IMAGE" ]]; then
      TARGET_VISION_IMAGE="$ENV_OPEN_CANVAS_VISION_IMAGE"
    else
      TARGET_VISION_IMAGE="ghcr.io/josua-tsx/open-canvas-vision:latest"
    fi
  fi
  export OPEN_CANVAS_VISION_IMAGE="$TARGET_VISION_IMAGE"
fi

export OPEN_CANVAS_ENV_FILE="$ENV_FILE"
export OPEN_CANVAS_DOMAIN="$ENV_OPEN_CANVAS_DOMAIN"
export OPEN_CANVAS_IMAGE="$TARGET_IMAGE"

run_compose() {
  docker compose -f "$COMPOSE_FILE" --env-file "$OPEN_CANVAS_ENV_FILE" ${COMPOSE_PROFILE_ARGS[@]+"${COMPOSE_PROFILE_ARGS[@]}"} "$@"
}

# 3. Capture immutable prior image references BEFORE docker pull.
capture_prior_image() {
  local service="$1"
  local state_key="$2"
  local cid img_id digest found=""
  cid="$(run_compose ps -q "$service" 2>/dev/null | head -n 1 || true)"
  if [[ -n "$cid" ]]; then
    img_id="$(docker inspect --format '{{.Image}}' "$cid" 2>/dev/null || true)"
    if [[ -n "$img_id" ]]; then
      digest="$(docker image inspect --format '{{if .RepoDigests}}{{index .RepoDigests 0}}{{end}}' "$img_id" 2>/dev/null || true)"
      if [[ -n "$digest" ]]; then
        found="$digest"
      else
        found="$img_id"
      fi
    fi
  fi

  if [[ -z "$found" && -f "$STATE_FILE" ]]; then
    while IFS= read -r state_line || [[ -n "$state_line" ]]; do
      state_line="${state_line%$'\r'}"
      if [[ "$state_line" == "${state_key}="* ]]; then
        found="${state_line#"${state_key}="}"
        break
      fi
    done < "$STATE_FILE"
  fi
  printf '%s' "$found"
}

PREVIOUS_IMAGE="$(capture_prior_image open-canvas LAST_GOOD_IMAGE)"
PREVIOUS_VISION_IMAGE=""
if [[ "$VISION_PROFILE_ACTIVE" -eq 1 ]]; then
  PREVIOUS_VISION_IMAGE="$(capture_prior_image open-canvas-vision LAST_GOOD_VISION_IMAGE)"
fi

# 4. Isolated ephemeral GHCR auth & pull (never touches ~/.docker/config.json).
if [[ -n "$GHCR_USER" ]]; then
  GHCR_TOKEN=""
  IFS= read -r GHCR_TOKEN || true
  if [[ -z "$GHCR_TOKEN" ]]; then
    echo "ERROR: --ghcr-user provided but no registry token was supplied on stdin." >&2
    exit 1
  fi
  CREATED_DOCKER_CONFIG="$(mktemp -d "${TMPDIR:-/tmp}/open-canvas-docker.XXXXXX")"
  export DOCKER_CONFIG="$CREATED_DOCKER_CONFIG"
  printf '%s\n' "$GHCR_TOKEN" | docker login ghcr.io --username "$GHCR_USER" --password-stdin
fi

echo "Pulling target image: $TARGET_IMAGE"
run_compose pull open-canvas
if [[ "$VISION_PROFILE_ACTIVE" -eq 1 ]]; then
  echo "Pulling target vision image: $TARGET_VISION_IMAGE"
  run_compose pull open-canvas-vision
fi

wait_for_container_healthy() {
  local service="$1"
  local elapsed=0
  local cid status
  while [[ "$elapsed" -lt "$HEALTH_TIMEOUT" ]]; do
    cid="$(run_compose ps -q "$service" 2>/dev/null | head -n 1 || true)"
    if [[ -n "$cid" ]]; then
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || true)"
      if [[ "$status" == "healthy" ]]; then
        return 0
      fi
      if [[ "$status" == "unhealthy" || "$status" == "exited" || "$status" == "dead" ]]; then
        return 1
      fi
    fi
    sleep "$HEALTH_INTERVAL"
    elapsed=$((elapsed + HEALTH_INTERVAL))
  done
  return 1
}

wait_for_external_health() {
  if [[ "$SKIP_EXTERNAL_HEALTH" -eq 1 ]]; then
    return 0
  fi
  local elapsed=0
  local url="https://${OPEN_CANVAS_DOMAIN}/api/health"
  local body=""
  while [[ "$elapsed" -lt "$HEALTH_TIMEOUT" ]]; do
    if body="$(curl -fsS --max-time 5 "$url" 2>/dev/null)"; then
      if [[ "$body" == *'"status":"ok"'* || "$body" == *'"status": "ok"'* ]]; then
        return 0
      fi
    fi
    sleep "$HEALTH_INTERVAL"
    elapsed=$((elapsed + HEALTH_INTERVAL))
  done
  return 1
}

deploy_and_verify() {
  if ! run_compose up -d --no-build --no-deps open-canvas; then
    return 1
  fi
  if ! wait_for_container_healthy open-canvas; then
    return 1
  fi
  if [[ "$VISION_PROFILE_ACTIVE" -eq 1 ]]; then
    if ! run_compose up -d --no-build --no-deps open-canvas-vision; then
      return 1
    fi
    if ! wait_for_container_healthy open-canvas-vision; then
      return 1
    fi
  fi
  if ! run_compose up -d --no-build; then
    return 1
  fi
  if ! wait_for_external_health; then
    return 1
  fi
  return 0
}

# 5. Deploy & verify; automatically roll back on any failure.
if ! deploy_and_verify; then
  echo "ERROR: Deployment verification failed for $TARGET_IMAGE. Capturing last 100 log lines:" >&2
  run_compose logs --tail=100 open-canvas >&2 || true
  if [[ "$VISION_PROFILE_ACTIVE" -eq 1 ]]; then
    run_compose logs --tail=100 open-canvas-vision >&2 || true
  fi

  if [[ -n "$PREVIOUS_IMAGE" ]]; then
    echo "Rolling back to previous image: $PREVIOUS_IMAGE" >&2
    export OPEN_CANVAS_IMAGE="$PREVIOUS_IMAGE"
    if [[ "$VISION_PROFILE_ACTIVE" -eq 1 ]]; then
      if [[ -n "$PREVIOUS_VISION_IMAGE" ]]; then
        echo "Rolling back vision sidecar to previous image: $PREVIOUS_VISION_IMAGE" >&2
        export OPEN_CANVAS_VISION_IMAGE="$PREVIOUS_VISION_IMAGE"
      else
        echo "Stopping and removing failed first-time open-canvas-vision container." >&2
        run_compose rm -sf open-canvas-vision >&2 || true
        VISION_PROFILE_ACTIVE=0
        export COMPOSE_PROFILES="$NON_VISION_COMPOSE_PROFILES"
        COMPOSE_PROFILE_ARGS=(${NON_VISION_PROFILE_ARGS[@]+"${NON_VISION_PROFILE_ARGS[@]}"})
      fi
    fi
    if deploy_and_verify; then
      echo "Rollback to $PREVIOUS_IMAGE succeeded and passed health checks." >&2
    else
      echo "CRITICAL: Rollback to $PREVIOUS_IMAGE also failed health checks." >&2
    fi
  else
    echo "ERROR: No previous image available to roll back to (first deploy failure)." >&2
  fi
  exit 1
fi

# 6. Persist LAST_GOOD_IMAGE (and LAST_GOOD_VISION_IMAGE) atomically and prune stale images (>168h).
STATE_TMP="${STATE_FILE}.tmp.$$"
{
  printf 'LAST_GOOD_IMAGE=%s\n' "$TARGET_IMAGE"
  if [[ "$VISION_PROFILE_ACTIVE" -eq 1 ]]; then
    printf 'LAST_GOOD_VISION_IMAGE=%s\n' "$TARGET_VISION_IMAGE"
  fi
} > "$STATE_TMP"
mv "$STATE_TMP" "$STATE_FILE"

docker image prune -a -f --filter "until=168h" || true
echo "Deployment succeeded: $TARGET_IMAGE"
