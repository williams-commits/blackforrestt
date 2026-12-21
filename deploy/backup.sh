#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env.production"
[[ -f "$ENV_FILE" ]] || { echo "Missing $ENV_FILE" >&2; exit 1; }
command -v docker >/dev/null || { echo "Docker is required." >&2; exit 1; }
command -v tar >/dev/null || { echo "tar is required." >&2; exit 1; }
command -v sha256sum >/dev/null || { echo "sha256sum is required." >&2; exit 1; }

read_env_value() {
  local key="$1"
  local value
  value="$(grep -E "^${key}=" "$ENV_FILE" | tail -1 | cut -d= -f2- || :)"
  value="$(printf '%s' "$value" | sed -e 's/^"//' -e 's/"$//' -e 's/\r$//')"
  printf '%s' "$value" | tr -d '[:space:]'
}

database_name_from_url() {
  local value
  value="$(printf '%s' "$1" | sed -E 's#^[^:]+://[^/]+/([^?]+).*#\1#')"
  [[ -n "$value" && "$value" != "$1" ]] || return 1
  printf '%s' "$value"
}

postgres_client_url() {
  printf '%s' "$1" \
    | sed -E 's/([?&])(schema|connection_limit|pool_timeout|pgbouncer|sslaccept)=[^&]*(&|$)/\1/g; s/[?&]$//'
}

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="${1:-$ROOT/backups/$STAMP}"
if [[ "$DEST" != /* ]]; then DEST="$ROOT/$DEST"; fi
if [[ -e "$DEST" ]] && [[ -n "$(find "$DEST" -mindepth 1 -maxdepth 1 -print -quit)" ]]; then
  echo "Backup destination must be empty: $DEST" >&2
  exit 1
fi
mkdir -p "$DEST"
DEST="$(cd "$DEST" && pwd)"
STAGING="$(mktemp -d "$DEST/.backup-stage.XXXXXX")"
trap 'rm -rf "$STAGING"' EXIT

COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$ROOT/deploy/docker-compose.prod.yml")
DATABASE_URL_CFG="$(read_env_value DATABASE_URL)"
CRM_DATABASE_URL_CFG="$(read_env_value CRM_DATABASE_URL)"
[[ -n "$DATABASE_URL_CFG" ]] || { echo "DATABASE_URL is required for a complete backup." >&2; exit 1; }

DATABASE_MODE=external
if [[ "$DATABASE_URL_CFG" == *@postgres:* ]]; then DATABASE_MODE=in_stack; fi
CRM_DATABASE_MODE=in_stack
if [[ -n "$CRM_DATABASE_URL_CFG" && "$CRM_DATABASE_URL_CFG" != *@postgres:* ]]; then
  CRM_DATABASE_MODE=external
fi

POSTGRES_USER="$("${COMPOSE[@]}" exec -T postgres printenv POSTGRES_USER)"
POSTGRES_DB="$("${COMPOSE[@]}" exec -T postgres printenv POSTGRES_DB)"
DATABASE_NAME="$(database_name_from_url "$DATABASE_URL_CFG")" || {
  echo "Could not determine the database name from DATABASE_URL." >&2
  exit 1
}
if [[ "$DATABASE_MODE" == in_stack && "$DATABASE_NAME" != "$POSTGRES_DB" ]]; then
  echo "DATABASE_URL targets \"$DATABASE_NAME\" but the Postgres service initializes \"$POSTGRES_DB\"." >&2
  echo "Refusing to create a backup of the wrong database." >&2
  exit 1
fi

if [[ "$DATABASE_MODE" == in_stack ]]; then
  "${COMPOSE[@]}" exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "$DEST/postgres.dump"
else
  DATABASE_CLIENT_URL="$(postgres_client_url "$DATABASE_URL_CFG")"
  docker run --rm --network host -i \
    --env "DATABASE_URL=$DATABASE_CLIENT_URL" \
    --entrypoint sh postgres:17-alpine \
    -ec 'pg_dump --format=custom "$DATABASE_URL"' > "$DEST/postgres.dump"
fi

CRM_DATABASE_NAME=blckforest_crm
if [[ "$CRM_DATABASE_MODE" == in_stack ]]; then
  "${COMPOSE[@]}" exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$CRM_DATABASE_NAME" -Fc > "$DEST/crm-postgres.dump"
else
  CRM_DATABASE_NAME="$(database_name_from_url "$CRM_DATABASE_URL_CFG")" || {
    echo "Could not determine the database name from CRM_DATABASE_URL." >&2
    exit 1
  }
  CRM_DATABASE_CLIENT_URL="$(postgres_client_url "$CRM_DATABASE_URL_CFG")"
  docker run --rm --network host -i \
    --env "CRM_DATABASE_URL=$CRM_DATABASE_CLIENT_URL" \
    --entrypoint sh postgres:17-alpine \
    -ec 'pg_dump --format=custom "$CRM_DATABASE_URL"' > "$DEST/crm-postgres.dump"
fi

"${COMPOSE[@]}" exec -T redis redis-cli SAVE >/dev/null
REDIS_ID="$("${COMPOSE[@]}" ps -q redis)"
[[ -n "$REDIS_ID" ]] || { echo "Redis container must be running for backup." >&2; exit 1; }
docker cp "$REDIS_ID:/data/dump.rdb" "$DEST/redis-dump.rdb"

MINIO_ID="$("${COMPOSE[@]}" ps -q minio)"
[[ -n "$MINIO_ID" ]] || { echo "MinIO container must be running for backup." >&2; exit 1; }
mkdir -p "$STAGING/minio-data"
docker cp "$MINIO_ID:/data/." "$STAGING/minio-data/"
tar -C "$STAGING" -czf "$DEST/minio-data.tar.gz" minio-data

# These community images are no longer available from their public registry.
MINIO_SERVER_IMAGE="$(grep -E '^  minio:' -A1 "$ROOT/deploy/docker-compose.prod.yml" | grep 'image:' | head -1 | sed -E 's/.*image: *//;s/[" ]//g')"
MINIO_MC_IMAGE="$(grep -E '^  minio-init:' -A1 "$ROOT/deploy/docker-compose.prod.yml" | grep 'image:' | head -1 | sed -E 's/.*image: *//;s/[" ]//g')"
docker save "$MINIO_SERVER_IMAGE" "$MINIO_MC_IMAGE" | gzip > "$DEST/minio-images.tgz"

CRM_ID="$("${COMPOSE[@]}" ps -q crm)"
[[ -n "$CRM_ID" ]] || { echo "CRM container must be running for attachment backup." >&2; exit 1; }
mkdir -p "$STAGING/crm-attachments"
docker cp "$CRM_ID:/app/uploads/attachments/." "$STAGING/crm-attachments/"
tar -C "$STAGING" -czf "$DEST/crm-attachments.tar.gz" crm-attachments

tar -tzf "$DEST/minio-data.tar.gz" >/dev/null
tar -tzf "$DEST/crm-attachments.tar.gz" >/dev/null
gzip -t "$DEST/minio-images.tgz"
if [[ "$DATABASE_MODE" == in_stack ]]; then
  "${COMPOSE[@]}" exec -T postgres pg_restore --list - < "$DEST/postgres.dump" >/dev/null
else
  DATABASE_CLIENT_URL="$(postgres_client_url "$DATABASE_URL_CFG")"
  docker run --rm --network host -i \
    --env "DATABASE_URL=$DATABASE_CLIENT_URL" \
    --entrypoint sh postgres:17-alpine \
    -ec 'pg_restore --list -' < "$DEST/postgres.dump" >/dev/null
fi
if [[ "$CRM_DATABASE_MODE" == in_stack ]]; then
  "${COMPOSE[@]}" exec -T postgres pg_restore --list - < "$DEST/crm-postgres.dump" >/dev/null
else
  CRM_DATABASE_CLIENT_URL="$(postgres_client_url "$CRM_DATABASE_URL_CFG")"
  docker run --rm --network host -i \
    --env "CRM_DATABASE_URL=$CRM_DATABASE_CLIENT_URL" \
    --entrypoint sh postgres:17-alpine \
    -ec 'pg_restore --list -' < "$DEST/crm-postgres.dump" >/dev/null
fi

SOURCE_COMMIT="$(git -C "$ROOT" rev-parse HEAD)"
SOURCE_BRANCH="$(git -C "$ROOT" branch --show-current)"
SOURCE_DIRTY=no
if [[ -n "$(git -C "$ROOT" status --porcelain)" ]]; then SOURCE_DIRTY=yes; fi
{
  printf 'format_version=2\n'
  printf 'created_at=%s\n' "$STAMP"
  printf 'primary_database=%s\n' "$DATABASE_NAME"
  printf 'primary_database_mode=%s\n' "$DATABASE_MODE"
  printf 'crm_database=%s\n' "$CRM_DATABASE_NAME"
  printf 'crm_database_mode=%s\n' "$CRM_DATABASE_MODE"
  printf 'source_commit=%s\n' "$SOURCE_COMMIT"
  printf 'source_branch=%s\n' "$SOURCE_BRANCH"
  printf 'source_dirty=%s\n' "$SOURCE_DIRTY"
} > "$DEST/METADATA"

(
  cd "$DEST"
  sha256sum postgres.dump crm-postgres.dump redis-dump.rdb minio-data.tar.gz \
    minio-images.tgz crm-attachments.tar.gz METADATA > SHA256SUMS
  sha256sum -c SHA256SUMS
)
echo "Backup written to $DEST"
