#!/usr/bin/env bash
# Test only. No hosted endpoints, real mailboxes, or project credentials.
set -Eeuo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
unset DOCKER_HOST DOCKER_CONTEXT SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD
test "$(docker context show)" = default || { echo 'A default local Docker runner is required.' >&2; exit 1; }
scratch="$(mktemp -d)"
cleanup() {
  timeout --kill-after=5s 30s supabase --workdir "$scratch" stop --no-backup >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT
mkdir "$scratch/supabase"
project="tv_mail_${scratch##*.}"
sed -e "s/^project_id = .*/project_id = \"${project,,}\"/" \
  -e 's|http://localhost:5173|http://127.0.0.1:5173|g' supabase/config.toml > "$scratch/supabase/config.toml"
cat >> "$scratch/supabase/config.toml" <<'TOML'

[auth.email]
enable_signup = true
enable_confirmations = true
max_frequency = "1s"
TOML
# No app tables or external mail are needed; use the CLI's default local Mailpit.
timeout --kill-after=5s 360s supabase --workdir "$scratch" start \
  -x studio,storage-api,edge-runtime,logflare,vector,imgproxy,postgres-meta,realtime,supavisor >/dev/null
supabase --workdir "$scratch" status -o json > "$scratch/stack.json"
timeout --kill-after=5s 90s node scripts/test-local-auth-email.mjs "$scratch/stack.json"
