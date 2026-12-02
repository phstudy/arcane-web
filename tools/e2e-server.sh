#!/usr/bin/env bash
# Builds this client and serves it from arcane-server at /play/ for the end-to-end test (tests/e2e/), with a
# throwaway database and arcane-server's battle server on the next port (the browser plays every battle there). Prints
# "URL <url>" once both answer, then runs until stopped (SIGTERM / SIGINT stop both servers and delete the database).
#
#   ARCANE_DATA_DIR      the server's data folder holding the content set (required)
#   ARCANE_SERVER_REPO   arcane-server's checkout (default: the folder next to this repo that holds src/arcane_server)
#   ARCANE_PORT          the port (default: a free one); a fixed port keeps the browser origin, and with it the
#                        content set a persistent browser profile imported, the same from run to run. The battle
#                        server takes the next port (it must be free too)
#   ARCANE_ENGINE_CMD    the battle engine helper's command (passed on; default: the server checkout's battle host,
#                        set up once with `uv run python tools/battle_host.py setup --apk <APK>` there)
#   ARCANE_E2E_NO_BUILD  set to skip `npm run build` (dist/ is already current)
#   ARCANE_PROFILE       the server's rules (default multiplayer; single: server-played friends and population)
#   ARCANE_SCENARIO_ROUTE the server's quick-entry scenario route (1: on; single-player profile only), passed on: the
#                        verification CLI's `start --scenario` sets it with ARCANE_PROFILE=single
#   ARCANE_POPULATION_SEED the server-played population (default off; a seed: on, e.g. social-settings' friends)
#   ARCANE_E2E_DB        a database file to use and keep (default: a throwaway one): a spec that moves the calendar on
#                        restarts the server on the same database with another ARCANE_GAME_EPOCH (club-war.spec.ts)
#   ARCANE_GAME_EPOCH, ARCANE_GAME_FROZEN
#                        the server's calendar (passed on): a spec that needs a date names it (e.g. social-settings:
#                        ARCANE_PROFILE=single ARCANE_GAME_EPOCH=2024-01-03)
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
server_repo="${ARCANE_SERVER_REPO:-}"
if [[ -z "$server_repo" ]]; then
  for d in "$here"/../*/src/arcane_server; do [[ -d "$d" ]] && { server_repo="$(cd "$d/../.." && pwd)"; break; }; done
fi
: "${ARCANE_DATA_DIR:?set ARCANE_DATA_DIR to the server data folder holding the content set}"
[[ -d "$server_repo/src/arcane_server" ]] || { echo "no arcane-server checkout found (set ARCANE_SERVER_REPO)" >&2; exit 1; }

port_free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
if [[ -n "${ARCANE_PORT:-}" ]]; then
  port="$ARCANE_PORT"
else
  # a free port whose next port is free too (the battle server's)
  port="$(python3 -c '
import socket
while True:
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]
    t = socket.socket()
    try:
        t.bind(("127.0.0.1", p + 1)); print(p); break
    except OSError:
        pass
    finally:
        s.close(); t.close()
')"
fi
battle_port=$((port + 1))
for p in "$port" "$battle_port"; do port_free "$p" || { echo "port $p is in use (the game server takes ARCANE_PORT, its battle server the next one)" >&2; exit 1; }; done

if [[ -z "${ARCANE_E2E_NO_BUILD:-}" ]]; then
  (cd "$here" && npm run build >&2)
fi

tmp="$(mktemp -d)"
pid=""
battle_pid=""
stop() {
  for p in $pid $battle_pid; do kill "$p" 2>/dev/null || true; wait "$p" 2>/dev/null || true; done
  rm -rf "$tmp"
}
trap stop EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

(cd "$server_repo" && uv sync --quiet >&2)
# both servers' settings (arcane-server's README, "Hosting a server"): the battle server at ":<port>" is handed to the
# browser with the host it reached the game server at; the secret is this run's own
export ARCANE_DB="${ARCANE_E2E_DB:-$tmp/arcane.sqlite3}" ARCANE_PROFILE="${ARCANE_PROFILE:-multiplayer}" ARCANE_HOST=127.0.0.1 \
  ARCANE_PORT="$port" ARCANE_BATTLE_PORT="$battle_port" ARCANE_BATTLE_SERVER=":$battle_port" \
  ARCANE_BATTLE_SERVER_INTERNAL="http://127.0.0.1:$battle_port" ARCANE_GAME_INTERNAL_URL="http://127.0.0.1:$port" \
  ARCANE_BATTLE_SECRET="$(python3 -c 'import secrets; print(secrets.token_hex(16))')" \
  ARCANE_POPULATION_SEED="${ARCANE_POPULATION_SEED:-off}" ARCANE_EMAIL_CONNECT=on ARCANE_WEB_CLIENT_DIR="$here/dist" ARCANE_DATA_DIR="$ARCANE_DATA_DIR"
# the venv's python directly (not `uv run`), so the PIDs below are the servers' own and a kill reaches them
(cd "$server_repo" && exec .venv/bin/python -m arcane_server.battle_server >&2) &
battle_pid=$!
(cd "$server_repo" && exec .venv/bin/python -m arcane_server >&2) &
pid=$!

url="http://127.0.0.1:$port/play/"
until curl -sf -o /dev/null "$url" && curl -s -o /dev/null "http://127.0.0.1:$battle_port/"; do
  kill -0 "$pid" 2>/dev/null || { echo "arcane-server exited before serving $url" >&2; exit 1; }
  kill -0 "$battle_pid" 2>/dev/null || { echo "arcane-server's battle server exited before listening on $battle_port" >&2; exit 1; }
  sleep 0.2
done
echo "URL $url"
# either server ending ends the run (the other one is stopped on exit); a loop, not `wait -n` (macOS's bash 3.2)
while kill -0 "$pid" 2>/dev/null && kill -0 "$battle_pid" 2>/dev/null; do sleep 1; done
