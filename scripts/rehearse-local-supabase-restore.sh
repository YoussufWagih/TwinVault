#!/usr/bin/env bash
# Synthetic test only. Never pass hosted credentials, exports, or project URLs.
set -Eeuo pipefail
umask 077
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
command -v docker >/dev/null || { echo 'This rehearsal needs a local Docker runner.' >&2; exit 1; }
command -v supabase >/dev/null || { echo 'Install the pinned Supabase CLI from the rehearsal workflow.' >&2; exit 1; }
# Do not operate through an alternate Docker context or run linked commands.
unset DOCKER_HOST DOCKER_CONTEXT SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD
test "$(docker context show)" = default || { echo 'The default local Docker context is required.' >&2; exit 1; }
scratch="$(mktemp -d)"
project="tv_restore_${scratch##*.}"
source_id="${project,,}_source"
target_id="${project,,}_target"
active_dir=
startup_limit="${TV_RESTORE_STARTUP_TIMEOUT_SECONDS:-360}"
[[ "$startup_limit" =~ ^[1-9][0-9]{0,2}$ ]] && (( startup_limit <= 360 )) || {
  echo 'Startup timeout must be between 1 and 360 seconds.' >&2
  exit 1
}
phase() {
  printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"
}
stack_state() {
  local name="$1"
  # Never print full docker inspect data, environment variables, or container logs.
  phase "Container state for $name"
  timeout --kill-after=2s 8s docker ps --all --filter "name=$name" \
    --format '{{.Names}} {{.Status}}' || true
}
cleanup() {
  if [[ -n "$active_dir" ]]; then
    timeout --kill-after=5s 30s supabase --workdir "$active_dir" stop --no-backup >/dev/null 2>&1 || true
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

start_stack() {
  local name="$1"
  active_dir="$scratch/$name"
  mkdir -p "$active_dir/supabase"
  cp -R supabase/migrations "$active_dir/supabase/"
  sed "s/^project_id = .*/project_id = \"$name\"/" supabase/config.toml > "$active_dir/supabase/config.toml"
  # Auth, Storage, the API and PostgreSQL are required; skip unused services.
  local launch elapsed=0 result=0
  timeout --kill-after=5s "${startup_limit}s" supabase --workdir "$active_dir" start \
    -x studio,mailpit,edge-runtime,logflare,vector,imgproxy,postgres-meta,realtime,supavisor >/dev/null &
  launch=$!
  while kill -0 "$launch" 2>/dev/null; do
    sleep 1
    elapsed=$((elapsed + 1))
    if (( elapsed % 45 == 0 )); then stack_state "$name"; fi
  done
  wait "$launch" || result=$?
  if (( result != 0 )); then
    phase "Stack startup failed with exit $result (limit: ${startup_limit}s)"
    stack_state "$name"
    return "$result"
  fi
  supabase --workdir "$active_dir" status -o json > "$scratch/stack.json"
  db="supabase_db_$name"
  test "$(docker exec "$db" psql -XAtU postgres -d postgres -c 'select count(*) from auth.users')" = 0
}

phase "Start disposable source"
start_stack "$source_id"
phase "Export synthetic database and original file"
timeout --kill-after=5s 90s node scripts/rehearse-local-supabase-restore.mjs export "$scratch"
docker exec "$db" pg_dump -U postgres -d postgres --data-only --no-owner --no-privileges \
  --table=auth.users --table=auth.identities > "$scratch/auth.sql"
docker exec "$db" pg_dump -U postgres -d postgres --data-only --no-owner --no-privileges \
  --schema=public > "$scratch/app.sql"
supabase --workdir "$active_dir" stop --no-backup >/dev/null
active_dir=

phase "Start fresh disposable target"
start_stack "$target_id"
phase "Import synthetic database"
# This is a fresh stack configured only for the test. Prevent restore from
# generating new audit entries or making load order depend on FK cycles.
{ cat "$scratch/auth.sql"; cat "$scratch/app.sql"; } |
  docker exec -i "$db" psql -XU postgres -d postgres --set ON_ERROR_STOP=1 --single-transaction \
    --command 'SET session_replication_role = replica' --file - >/dev/null
phase "Restore original file and verify fresh sign-ins and isolation"
timeout --kill-after=5s 90s node scripts/rehearse-local-supabase-restore.mjs verify "$scratch"

