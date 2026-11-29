#!/usr/bin/env bash
#
# A throwaway igni server for the desktop/web app's end-to-end suite.
#
#   tools/app-e2e-stack.sh up       Postgres, Redis, the stub model, the API, the portal
#   tools/app-e2e-stack.sh seed      the account and organisation the app signs in with
#   tools/app-e2e-stack.sh down      stop everything this script started
#   tools/app-e2e-stack.sh status    the addresses, and whether they answer
#
# The app's browser suite has never talked to a real igni server: it
# drives a local igni-core backend, and igni server's own suite covers
# the server alone. This is the join — the same server, on loopback,
# with a model that answers and no model key anywhere.
#
# The model is the journey's stub (tools/e2e_journey/stub_openai.py),
# wired in as the deployment's inference backend through
# INFERENCE_BACKENDS, so the server's chat proxy has something to
# proxy to. That is the same seam the free-base journey uses, for the
# same reason: no CI has a model key.
#
# The portal is here because the app's sign-in is a browser sign-in:
# igni opens the deployment's own sign-in page and the browser comes
# back with a one-time code. A server with no portal has no sign-in
# page, and an app that cannot sign in proves nothing.
#
# Ports (override by env): Postgres 55511, Redis 56511, the API 17811,
# the portal 5211, the stub model 18111. Off the defaults the rest of
# the repository uses, and off the journey's, so both can run at once.
#
# The databases are containers, like the journey's. IGNI_APP_E2E_EXTERNAL_DB=1
# uses a Postgres and a Redis that are already running instead
# (POSTGRES_HOST/POSTGRES_PORT, REDIS_HOST/REDIS_PORT), for a machine
# with no Docker: the server itself is the same either way.
#
# Nothing is written into a checkout except $RUN (default
# tools/app_e2e/run, ignored): the server's .env is a copy of
# dist.env there.
set -euo pipefail

# A file with this script's settings, for a machine that keeps them
# somewhere else — a database password in a file rather than in a shell
# history. Read before every default below, so it wins.
if [ -n "${IGNI_APP_E2E_ENV_FILE:-}" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$IGNI_APP_E2E_ENV_FILE"
  set +a
fi

E2E="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER="$(cd "$E2E/.." && pwd)"
STATE="$E2E/app_e2e"
RUN="${IGNI_APP_E2E_RUN_DIR:-$STATE/run}"
LOGS="$RUN/logs"

#: Where the databases are, when they are not this script's containers.
#: The ambient POSTGRES_PORT/REDIS_PORT are read before the defaults
#: below shadow them.
AMBIENT_PG_PORT="${POSTGRES_PORT:-}"
AMBIENT_REDIS_PORT="${REDIS_PORT:-}"
PG_PORT="${IGNI_APP_E2E_PG_PORT:-55511}"
REDIS_PORT="${IGNI_APP_E2E_REDIS_PORT:-56511}"
API_PORT="${IGNI_APP_E2E_API_PORT:-17811}"
PORTAL_PORT="${IGNI_APP_E2E_PORTAL_PORT:-5211}"
STUB_PORT="${IGNI_APP_E2E_STUB_PORT:-18111}"
PG_HOST="${IGNI_APP_E2E_PG_HOST:-${POSTGRES_HOST:-127.0.0.1}}"
REDIS_HOST="${IGNI_APP_E2E_REDIS_HOST:-${REDIS_HOST:-127.0.0.1}}"

NAME="${IGNI_APP_E2E_NAME:-igni-app-e2e}"
PG="$NAME-pg"
REDIS="$NAME-redis"

API="http://127.0.0.1:$API_PORT"
PORTAL="http://127.0.0.1:$PORTAL_PORT"
STUB="http://127.0.0.1:$STUB_PORT"

#: A password for the containers that live for one run.
PG_PASSWORD="${IGNI_APP_E2E_DB_PASSWORD:-e2e-only-password}"
#: The database and its owner. The containers create these; with
#: IGNI_APP_E2E_EXTERNAL_DB=1 they are the ones already there, so a
#: machine with its own Postgres names its own.
PG_DB="${IGNI_APP_E2E_DB:-igni}"
PG_USER="${IGNI_APP_E2E_DB_USER:-igni}"
#: The model the server serves. The client's registry entry names the
#: same one, so a request for it reaches the stub.
MODEL=e2e-stub-model
#: The stub's answer. The app's suite asserts on it.
STUB_REPLY='STUB-REPLY: hello from the e2e stub model'

SPY="$SERVER/.venv/bin/python"

say() { printf '\033[36m→ %s\033[0m\n' "$*"; }
die() {
  printf '\033[31m✗ %s\033[0m\n' "$*" >&2
  exit 1
}
wait_http() {
  for _ in $(seq 1 "${2:-60}"); do
    curl -fsS -o /dev/null "$1" 2>/dev/null && return 0
    sleep 1
  done
  die "not answering: $1"
}

# Every service this script starts gets its own log and its own pid
# file, so `down` can take it and everything it spawned with it.
start_bg() {
  local name=$1
  shift
  nohup "$@" >"$LOGS/$name.log" 2>&1 &
  echo $! >"$RUN/$name.pid"
}

# A pid and everything below it. The portal's vite runs node children,
# and killing only the `npx` leaves them holding the port — which the
# next run then fails to bind.
kill_tree() {
  local pid=$1
  local child
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    kill_tree "$child"
  done
  kill "$pid" 2>/dev/null || true
}

stop_service() {
  local name=$1
  local pid
  [ -f "$RUN/$name.pid" ] || return 0
  pid="$(cat "$RUN/$name.pid")"
  kill_tree "$pid"
  rm -f "$RUN/$name.pid"
}

start_databases() {
  if [ "${IGNI_APP_E2E_EXTERNAL_DB:-0}" = "1" ]; then
    PG_PORT="${AMBIENT_PG_PORT:-$PG_PORT}"
    REDIS_PORT="${AMBIENT_REDIS_PORT:-$REDIS_PORT}"
    say "Postgres :$PG_HOST:$PG_PORT, Redis :$REDIS_HOST:$REDIS_PORT (already running)"
    return
  fi
  PG_HOST=127.0.0.1
  REDIS_HOST=127.0.0.1
  say "Postgres :$PG_PORT, Redis :$REDIS_PORT"
  docker rm -f "$PG" "$REDIS" >/dev/null 2>&1 || true
  docker run -d --name "$PG" -p "127.0.0.1:$PG_PORT:5432" \
    -e POSTGRES_USER="$PG_USER" -e POSTGRES_PASSWORD="$PG_PASSWORD" -e POSTGRES_DB="$PG_DB" \
    postgres:17.6-alpine >/dev/null
  docker run -d --name "$REDIS" -p "127.0.0.1:$REDIS_PORT:6379" redis:7.4-alpine >/dev/null
  # Probe only once initialisation is complete; see tools/restore-drill.sh.
  for _ in $(seq 1 90); do
    docker logs "$PG" 2>&1 | grep -q 'init process complete' && break
    sleep 1
  done
  for _ in $(seq 1 30); do
    docker exec "$PG" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1 && break
    sleep 1
  done
  docker exec "$PG" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1 ||
    {
      docker logs --tail 60 "$PG" >&2 || true
      die "Postgres never became ready"
    }
}

# The server's own environment: dist.env, edited the way an operator
# edits it, with the stub model wired in as the inference backend.
#
# The encryption key is kept beside the run directory, not inside it:
# the server encrypts its signing key under it, so a database that
# outlives one run (the external-database mode) needs the same key
# again, or the server cannot read what it wrote last time.
server_env() {
  cp "$SERVER/dist.env" "$RUN/server/.env"
  local key_file="$STATE/.secret_key"
  if [ ! -f "$key_file" ]; then
    python3 -c 'import base64, os, sys; sys.stdout.write(base64.urlsafe_b64encode(os.urandom(32)).decode())' >"$key_file"
    chmod 600 "$key_file"
  fi
  local key
  key="$(cat "$key_file")"
  "$SPY" -m tools.e2e_journey.server_env "$RUN/server/.env" \
    APP_ENV=dev \
    POSTGRES_HOST="$PG_HOST" POSTGRES_PORT="$PG_PORT" POSTGRES_USER="$PG_USER" POSTGRES_DB="$PG_DB" POSTGRES_PASSWORD="$PG_PASSWORD" \
    REDIS_HOST="$REDIS_HOST" REDIS_PORT="$REDIS_PORT" SECRET_ENCRYPTION_KEY="$key" \
    PUBLIC_BASE_URL="$API" PORTAL_BASE_URL="$PORTAL" OAUTH_REDIRECT_BASE_URL="$API" OAUTH_FRONTEND_BASE_URL="$PORTAL" \
    LOG_SIGN_IN_CODES=true SCIM_TOKEN=e2e-scim-token OAUTH_PROVIDERS='[]' EMAIL_ENABLED=false \
    INFERENCE_BACKENDS="[{\"id\":\"e2e-stub\",\"base_url\":\"$STUB/v1\",\"model\":\"$MODEL\",\"max_concurrent\":8,\"pools\":[\"chat\"]}]"
}

migrate() {
  say "migrate: the shared plane, then every organisation's database"
  (
    cd "$RUN/server" &&
      PYTHONPATH="$SERVER" "$SPY" -m alembic -c "$SERVER/alembic.ini" upgrade head >"$LOGS/migrate.log" 2>&1 &&
      PYTHONPATH="$SERVER" "$SPY" -m app.db.sql.tenant_migrations >>"$LOGS/migrate.log" 2>&1
  ) || {
    tail -20 "$LOGS/migrate.log"
    die "migrations did not apply"
  }
}

start_stub() {
  say "stub model :$STUB_PORT — $MODEL"
  : >"$LOGS/stub.jsonl"
  STUB_LOG="$LOGS/stub.jsonl" STUB_REPLY="$STUB_REPLY" \
    start_bg stub python3 "$E2E/e2e_journey/stub_openai.py" --port "$STUB_PORT" --model "$MODEL"
  wait_http "$STUB/v1/models" 20
}

start_api() {
  say "API :$API_PORT"
  (
    cd "$RUN/server" &&
      PYTHONPATH="$SERVER" start_bg api "$SPY" -m uvicorn app.main:app --host 127.0.0.1 --port "$API_PORT"
  )
  wait_http "$API/ready" 90
}

start_portal() {
  say "portal (vite) :$PORTAL_PORT -> $API"
  (
    cd "$SERVER/portal" &&
      IGNI_API_URL="$API" start_bg portal npx vite --port "$PORTAL_PORT" --strictPort --host 127.0.0.1
  )
  wait_http "$PORTAL/" 90
}

up() {
  [[ -x "$SPY" ]] || die "no server venv at $SERVER/.venv — run \`uv sync\` there"
  [[ -d "$SERVER/portal/node_modules" ]] || die "the portal's dependencies are missing — \`npm ci\` in portal/"
  down >/dev/null 2>&1 || true
  rm -rf "$RUN"
  mkdir -p "$LOGS" "$RUN/server"

  start_databases
  server_env
  migrate
  start_stub
  start_api
  start_portal

  python3 - "$RUN/stack.json" "$API" "$PORTAL" "$STUB" "$MODEL" <<'PY'
import json, sys
path, api, portal, stub, model = sys.argv[1:6]
with open(path, 'w') as handle:
    json.dump({'api_url': api, 'portal_url': portal, 'stub_url': stub, 'model': model}, handle, indent=2)
PY
  say "up — API $API, portal $PORTAL"
}

# The account the app signs in with, and the organisation it belongs to.
seed() {
  [ -f "$RUN/server/.env" ] || die "the stack is not up — run \`tools/app-e2e-stack.sh up\` first"
  (cd "$SERVER" && PYTHONPATH="$SERVER" "$SPY" -m tools.app_e2e.seed \
    --api "$API" --api-log "$LOGS/api.log" --out "$RUN/seed.json")
}

status() {
  for pair in "API:$API/ready" "portal:$PORTAL/" "stub:$STUB/v1/models"; do
    local name="${pair%%:*}"
    local url="${pair#*:}"
    if curl -fsS -o /dev/null --max-time 3 "$url" 2>/dev/null; then
      printf '%s is answering (%s)\n' "$name" "$url"
    else
      printf '%s is not answering (%s)\n' "$name" "$url"
    fi
  done
}

down() {
  for service in portal api stub; do
    stop_service "$service"
  done
  if [ "${IGNI_APP_E2E_EXTERNAL_DB:-0}" != "1" ]; then
    docker rm -f -v "$PG" "$REDIS" >/dev/null 2>&1 || true
  fi
  say "down"
}

case "${1:-}" in
up) up ;;
seed) seed ;;
status) status ;;
down) down ;;
*) echo "usage: $0 up|seed|status|down" >&2; exit 2 ;;
esac
