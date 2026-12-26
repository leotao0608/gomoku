#!/usr/bin/env bash
# Puts a backup back. On the server, in ~/gomoku:
#   ls backups
#   bash restore.sh backups/gomoku-2026-12-27_090000.dump
#
# The backup is first loaded into a NEW database next to the real one. Only if that worked do the two
# change places, so a damaged file changes nothing. The website is down for a few seconds.
# What was there before stays as "gomoku_before_restore", until the next restore.
set -euo pipefail

if [ ! -s "${1:-}" ]; then
  echo "Which backup? For example: bash restore.sh backups/gomoku-2026-12-27_090000.dump" >&2
  exit 1
fi
file=$(realpath "$1")
cd "$(dirname "$0")"

# run a program in the database's container, as the administrator
db() { docker compose exec -T db "$@"; }

echo "== 1. load the backup into a new database"
db dropdb -U postgres --if-exists gomoku_new
db createdb -U postgres --owner=gomoku gomoku_new
if ! db pg_restore -U postgres --no-owner --role=gomoku --exit-on-error -d gomoku_new < "$file"; then
  echo "This backup can't be loaded. Nothing was changed, the website still uses its database." >&2
  exit 1
fi

echo "== 2. swap the databases"
trap 'docker compose start backend' EXIT # whatever happens from here on: start the backend again
docker compose stop backend              # a database in use can't be renamed
db dropdb -U postgres --if-exists gomoku_before_restore
db psql -U postgres -v ON_ERROR_STOP=1 -q -c "
  BEGIN;
  ALTER DATABASE gomoku RENAME TO gomoku_before_restore;
  ALTER DATABASE gomoku_new RENAME TO gomoku;
  COMMIT;"

echo "Restored $(basename "$file")"
