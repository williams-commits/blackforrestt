#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env.production"
BACKUP_DIR="${1:-}"
[[ -n "$BACKUP_DIR" && -d "$BACKUP_DIR" ]] || {
  echo "Usage: CONFIRM_RESTORE=YES ./deploy/restore.sh /path/to/backup" >&2
  exit 1
}
[[ "${CONFIRM_RESTORE:-}" == "YES" ]] || {
  echo "Set CONFIRM_RESTORE=YES; restore is destructive." >&2
  exit 1
}
[[ -f "$ENV_FILE" ]] || { echo "Missing $ENV_FILE" >&2; exit 1; }
command -v docker >/dev/null || { echo "Docker is required." >&2; exit 1; }
command -v tar >/dev/null || { echo "tar is required." >&2; exit 1; }

BACKUP_DIR="$(cd "$BACKUP_DIR" && pwd)"
for file in postgres.dump crm-postgres.dump redis-dump.rdb minio-data.tar.gz \
  minio-images.tgz crm-attachments.tar.gz METADATA SHA256SUMS; do
  [[ -f "$BACKUP_DIR/$file" ]] || { echo "Missing backup file: $file" >&2; exit 1; }
done
(cd "$BACKUP_DIR" && sha256sum -c SHA256SUMS)

metadata_value() {
  local key="$1"
  local value
  value="$(grep -E "^${key}=" "$BACKUP_DIR/METADATA" | tail -1 | cut -d= -f2- || :)"
  printf '%s' "$value"
}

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

[[ "$(metadata_value format_version)" == "2" ]] || {
  echo "Unsupported or incomplete backup format; expected format_version=2." >&2
  exit 1
}
[[ "$(metadata_value source_dirty)" == "no" ]] || {
  echo "Backup was made from a dirty source tree and cannot be reproduced safely." >&2
  exit 1
}
BACKUP_COMMIT="$(metadata_value source_commit)"
CURRENT_COMMIT="$(git -C "$ROOT" rev-parse HEAD)"
[[ -n "$BACKUP_COMMIT" && "$BACKUP_COMMIT" == "$CURRENT_COMMIT" ]] || {
  echo "Check out backup source commit ${BACKUP_COMMIT:-unknown} before restoring (current: $CURRENT_COMMIT)." >&2
  exit 1
}
[[ -z "$(git -C "$ROOT" status --porcelain)" ]] || {
  echo "The checked-out source tree has local changes; restore requires a clean checkout." >&2
  exit 1
}

DATABASE_URL_CFG="$(read_env_value DATABASE_URL)"
CRM_DATABASE_URL_CFG="$(read_env_value CRM_DATABASE_URL)"
[[ -n "$DATABASE_URL_CFG" ]] || { echo "DATABASE_URL is required for restore." >&2; exit 1; }

DATABASE_MODE=external
if [[ "$DATABASE_URL_CFG" == *@postgres:* ]]; then DATABASE_MODE=in_stack; fi
CRM_DATABASE_MODE=in_stack
if [[ -n "$CRM_DATABASE_URL_CFG" && "$CRM_DATABASE_URL_CFG" != *@postgres:* ]]; then
  CRM_DATABASE_MODE=external
fi
DATABASE_NAME="$(database_name_from_url "$DATABASE_URL_CFG")" || {
  echo "Could not determine the database name from DATABASE_URL." >&2
  exit 1
}
CRM_DATABASE_NAME=blckforest_crm
if [[ "$CRM_DATABASE_MODE" == external ]]; then
  CRM_DATABASE_NAME="$(database_name_from_url "$CRM_DATABASE_URL_CFG")" || {
    echo "Could not determine the database name from CRM_DATABASE_URL." >&2
    exit 1
  }
fi
[[ "$(metadata_value primary_database_mode)" == "$DATABASE_MODE" \
  && "$(metadata_value primary_database)" == "$DATABASE_NAME" ]] || {
  echo "Primary database target does not match this backup's metadata." >&2
  exit 1
}
[[ "$(metadata_value crm_database_mode)" == "$CRM_DATABASE_MODE" \
  && "$(metadata_value crm_database)" == "$CRM_DATABASE_NAME" ]] || {
  echo "CRM database target does not match this backup's metadata." >&2
  exit 1
}

tar -tzf "$BACKUP_DIR/minio-data.tar.gz" >/dev/null
tar -tzf "$BACKUP_DIR/crm-attachments.tar.gz" >/dev/null
gzip -t "$BACKUP_DIR/minio-images.tgz"

COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$ROOT/deploy/docker-compose.prod.yml")

# Bring back the pinned MinIO images before Compose tries to pull them.
docker load --input "$BACKUP_DIR/minio-images.tgz"
"${COMPOSE[@]}" pull postgres redis caddy clamav
"${COMPOSE[@]}" build app trade crm malware-scanner

# Fail on invalid domain routing before touching the databases or data volumes.
bash "$ROOT/deploy/render-caddy.sh" "$ENV_FILE"

for service in caddy app trade crm minio-init minio redis; do
  container_id="$("${COMPOSE[@]}" ps -q "$service")"
  if [[ -n "$container_id" ]]; then
    "${COMPOSE[@]}" stop "$service"
  fi
done

"${COMPOSE[@]}" up -d postgres
POSTGRES_READY=false
for _ in {1..60}; do
  if "${COMPOSE[@]}" exec -T postgres pg_isready -q; then
    POSTGRES_READY=true
    break
  fi
  sleep 2
done
[[ "$POSTGRES_READY" == true ]] || { echo "PostgreSQL did not become ready." >&2; exit 1; }

POSTGRES_USER="$("${COMPOSE[@]}" exec -T postgres printenv POSTGRES_USER)"
POSTGRES_DB="$("${COMPOSE[@]}" exec -T postgres printenv POSTGRES_DB)"
if [[ "$DATABASE_MODE" == in_stack && "$POSTGRES_DB" != "$DATABASE_NAME" ]]; then
  echo "Postgres service database \"$POSTGRES_DB\" does not match backup target \"$DATABASE_NAME\"." >&2
  exit 1
fi

"${COMPOSE[@]}" exec -T postgres pg_restore --list - < "$BACKUP_DIR/postgres.dump" >/dev/null
"${COMPOSE[@]}" exec -T postgres pg_restore --list - < "$BACKUP_DIR/crm-postgres.dump" >/dev/null

recreate_local_database() {
  local database="$1"
  [[ "$database" =~ ^[A-Za-z0-9_-]+$ ]] || {
    echo "Invalid in-stack database name in backup metadata." >&2
    exit 1
  }
  [[ "$database" != postgres && "$database" != template0 && "$database" != template1 ]] || {
    echo "Refusing to replace a PostgreSQL system database." >&2
    exit 1
  }
  "${COMPOSE[@]}" exec -T postgres psql -U "$POSTGRES_USER" -d postgres \
    -v "target_db=$database" -v "owner=$POSTGRES_USER" <<'SQL'
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = :'target_db' AND pid <> pg_backend_pid();
SELECT format('DROP DATABASE IF EXISTS %I', :'target_db') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'target_db', :'owner') \gexec
SQL
}

restore_local_database() {
  local database="$1"
  local dump="$2"
  recreate_local_database "$database"
  "${COMPOSE[@]}" exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$database" \
    --no-owner --exit-on-error < "$dump"
}

restore_external_primary_database() {
  DATABASE_CLIENT_URL="$(postgres_client_url "$DATABASE_URL_CFG")"
  docker run --rm --network host -i \
    --env "DATABASE_URL=$DATABASE_CLIENT_URL" \
    --entrypoint sh postgres:17-alpine \
    -ec 'pg_restore --dbname="$DATABASE_URL" --clean --if-exists --no-owner --exit-on-error' \
    < "$BACKUP_DIR/postgres.dump"
}

restore_external_crm_database() {
  CRM_DATABASE_CLIENT_URL="$(postgres_client_url "$CRM_DATABASE_URL_CFG")"
  docker run --rm --network host -i \
    --env "CRM_DATABASE_URL=$CRM_DATABASE_CLIENT_URL" \
    --entrypoint sh postgres:17-alpine \
    -ec 'pg_restore --dbname="$CRM_DATABASE_URL" --clean --if-exists --no-owner --exit-on-error' \
    < "$BACKUP_DIR/crm-postgres.dump"
}

if [[ "$DATABASE_MODE" == in_stack ]]; then
  restore_local_database "$DATABASE_NAME" "$BACKUP_DIR/postgres.dump"
else
  restore_external_primary_database
fi
if [[ "$CRM_DATABASE_MODE" == in_stack ]]; then
  restore_local_database "$CRM_DATABASE_NAME" "$BACKUP_DIR/crm-postgres.dump"
else
  restore_external_crm_database
fi

"${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh redis \
  -ec 'for item in /data/* /data/.[!.]* /data/..?*; do if [ -e "$item" ] || [ -L "$item" ]; then rm -rf "$item"; fi; done; cat > /data/dump.rdb' \
  < "$BACKUP_DIR/redis-dump.rdb"
"${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh minio \
  -ec 'for item in /data/* /data/.[!.]* /data/..?*; do if [ -e "$item" ] || [ -L "$item" ]; then rm -rf "$item"; fi; done; tar -xzf - -C /data --strip-components=1' \
  < "$BACKUP_DIR/minio-data.tar.gz"
"${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh crm \
  -ec 'for item in /app/uploads/attachments/* /app/uploads/attachments/.[!.]* /app/uploads/attachments/..?*; do if [ -e "$item" ] || [ -L "$item" ]; then rm -rf "$item"; fi; done; tar -xzf - -C /app/uploads/attachments --strip-components=1' \
  < "$BACKUP_DIR/crm-attachments.tar.gz"

"${COMPOSE[@]}" up -d postgres redis minio minio-init
"${COMPOSE[@]}" run --rm --no-deps app npx prisma migrate deploy
"${COMPOSE[@]}" run --rm --no-deps crm npx prisma migrate deploy
"${COMPOSE[@]}" up -d app trade crm caddy
"${COMPOSE[@]}" ps
echo "Restore complete. Run health, auth, CRM, and reconciliation checks before reopening traffic."
