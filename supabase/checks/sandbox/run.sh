#!/usr/bin/env bash
# Run SQL checks against a throwaway local Postgres with Supabase stand-ins.
#
#   supabase/checks/sandbox/run.sh [setup.sql ...] -- [check.sql ...]
#
# Setup files (migrations, example data) are applied in order and must not fail.
# Each check runs in its own psql session. A check passes when its output has a
# "CHECK RESULTS:" line and no failed entry: format('%s', boolean) prints t or f,
# so "name=f" (or "name=false") is a failure, and so is "name=" (a NULL comparison).
# SANDBOX_VERBOSE=1 prints the results.
# Needs initdb, pg_ctl and psql on PATH (Homebrew postgresql). Nothing here touches Supabase.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
port=54329
owner_uid='00000000-0000-0000-0000-0000000000aa'

setup=()
checks=()
seen_separator=0
for arg in "$@"; do
  if [[ "$arg" == "--" ]]; then
    seen_separator=1
  elif [[ $seen_separator -eq 0 ]]; then
    setup+=("$arg")
  else
    checks+=("$arg")
  fi
done

if [[ ${#setup[@]} -eq 0 && ${#checks[@]} -eq 0 ]]; then
  exit 0
fi

tmp="$(mktemp -d)"
cleanup() {
  local rc=$?
  pg_ctl -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
  exit $rc
}
trap cleanup EXIT

initdb -D "$tmp/data" -U postgres -A trust >/dev/null
pg_ctl -D "$tmp/data" -o "-p $port -k $tmp -c listen_addresses=''" -l "$tmp/server.log" -w start >/dev/null

run_psql() {
  psql -h "$tmp" -p "$port" -U postgres -d postgres -X -q "$@"
}

failed=0

apply() {
  if ! out="$(run_psql -v ON_ERROR_STOP=1 -f "$1" 2>&1)"; then
    echo "FAIL setup $(basename "$1"): $out"
    exit 1
  fi
}

apply "$here/stubs.sql"
apply "$repo/supabase/migrations/20261102000001_app_owner.sql"
run_psql -v ON_ERROR_STOP=1 -c "INSERT INTO public.app_owner (user_id) VALUES ('$owner_uid');" >/dev/null
for file in ${setup[@]+"${setup[@]}"}; do
  apply "$file"
done

for file in ${checks[@]+"${checks[@]}"}; do
  out="$(run_psql -f "$file" 2>&1 || true)"
  results="$(grep 'CHECK RESULTS:' <<<"$out" || true)"
  # A comparison with NULL prints an empty value ("name="), which is a failure too.
  if [[ -n "$results" ]] && ! grep -qE '[a-z0-9_]=(f|false)?( |$)' <<<"$results"; then
    echo "PASS $(basename "$file") ($(grep -oE '=(t|true)( |$)' <<<"$results" | wc -l | tr -d ' ') checks)"
    if [[ -n "${SANDBOX_VERBOSE:-}" ]]; then
      echo "$results"
    fi
  else
    echo "FAIL $(basename "$file"): $out"
    failed=1
  fi
done

exit $failed
