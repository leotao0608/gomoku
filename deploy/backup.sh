#!/usr/bin/env bash
# Saves the database every day. Runs in the container "backup" (compose.yaml here), not by hand, except:
#   docker compose exec backup bash /backup.sh once      make one right now
#
# The files are in ~/gomoku/backups on the server, one per day, and are deleted after two weeks. They
# contain everything: accounts, games and messages. They are on the SAME server as the database, so
# they help against a mistake, not against losing the server: copy them to the laptop too (README.md).
# To go back to one of them: restore.sh
set -uo pipefail
umask 077 # only the owner may read the files

DIR=${BACKUP_DIR:-/backups}
KEEP_DAYS=14

backup() {
  local file
  file="$DIR/gomoku-$(date -u +%Y-%m-%d_%H%M%S).dump"
  # Under another name until it's complete: a file that ends in .dump is never half a backup.
  # (Which database, user and password: PGHOST, PGDATABASE, PGUSER, PGPASSWORD in compose.yaml.)
  if pg_dump --format=custom --file="$file.part" && mv "$file.part" "$file"; then
    chown --reference="$DIR" "$file" # belongs to whoever owns the folder, not to root
    echo "saved $file ($(stat -c %s "$file") bytes)"
    # only after a new one worked: if backups keep failing, the old ones stay
    find "$DIR" -name 'gomoku-*.dump' -mtime "+$KEEP_DAYS" -delete
  else
    rm -f "$file.part"
    echo "BACKUP FAILED" >&2
    return 1
  fi
}

if [ "${1:-}" = once ]; then
  backup
  exit
fi

while true; do
  if backup; then sleep 1d; else sleep 10m; fi
done
