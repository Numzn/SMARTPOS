#!/usr/bin/env bash
# Nightly database backup. Keeps KEEP copies here and, when BACKUP_REMOTE is set
# (user@host:/path, using an SSH key), copies each one off this server.
set -euo pipefail
umask 077

DIR="${BACKUP_DIR:-$HOME/smartpos-backups/nightly}"
KEEP="${KEEP:-14}"
CONTAINER="${PG_CONTAINER:-smart-pos-postgres}"
mkdir -p "$DIR"

file="$DIR/smartpos-$(date +%F-%H%M%S).dump"
docker exec "$CONTAINER" sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$file.partial"
# Refuse to keep a dump that cannot be read back.
docker exec -i "$CONTAINER" pg_restore -l < "$file.partial" > /dev/null
mv "$file.partial" "$file"

ls -1t "$DIR"/smartpos-*.dump | tail -n +"$((KEEP + 1))" | xargs -r rm --

if [ -n "${BACKUP_REMOTE:-}" ]; then
  scp -q -o BatchMode=yes "$file" "$BACKUP_REMOTE/"
  echo "$(date -Is) backed up $file and copied to the remote"
else
  echo "$(date -Is) backed up $file (no off-server destination set)"
fi
