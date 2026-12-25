#!/usr/bin/env bash
# Prove a backup is restorable: load the database into a THROWAWAY MariaDB container and check it, and read the uploads archive.
# Touches nothing that is running. Needs only Docker.
#
#   docker/verify-backup.sh /var/backups/noagenda/db-app-20261115-031500.sql.gz
#   docker/verify-backup.sh                      # the newest backup of every instance in $BACKUP_DIR (/var/backups/noagenda)
#
# The uploads archive is the one with the same name (uploads-app-20261115-031500.tar.gz).
#
# Run it from cron weekly on the newest backup and you will notice a broken backup in days, not in an emergency.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"

if [ $# -eq 0 ]; then
  dir="${BACKUP_DIR:-$DEFAULT_BACKUP_DIR}"
  # "db-app-20261115-031500.sql.gz" -> "db-app"; the names sort by time within an instance.
  mapfile -t names < <(find -H "$dir" -maxdepth 1 -name 'db-*.sql.gz' -printf '%f\n' 2>/dev/null | sed -E 's/-?[0-9]{8}-[0-9]{6}\.sql\.gz$//' | sort -u)
  [ "${#names[@]}" -gt 0 ] || { echo "No backup found in $dir (set BACKUP_DIR, or give a file)." >&2; exit 2; }
  status=0
  for name in "${names[@]}"; do
    newest="$(find -H "$dir" -maxdepth 1 -regextype posix-extended -regex ".*/$name-[0-9]{8}-[0-9]{6}\.sql\.gz" | sort | tail -1)"
    [ -n "$newest" ] || continue
    "${BASH_SOURCE[0]}" "$newest" || status=1
  done
  exit "$status"
fi
DUMP="$1"
[ -f "$DUMP" ] || { echo "No such file: $DUMP" >&2; exit 2; }

NAME="noagenda-verify-$$"
PW="$(openssl rand -hex 10)"
# -v: its volume holds a readable copy of everything in the backup.
cleanup() { docker rm -fv "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "Backup: $DUMP ($(du -h "$DUMP" | cut -f1), $(stat -c %y "$DUMP" | cut -d. -f1))"
gzip -t "$DUMP" || { echo "FAIL: the file is not a valid gzip archive"; exit 1; }

docker run -d --name "$NAME" -e MARIADB_ROOT_PASSWORD="$PW" -e MARIADB_DATABASE=verify mariadb:11.8 >/dev/null
# Over TCP: while it initialises, the image runs a temporary server that only listens on the socket.
for i in $(seq 1 60); do
  docker exec "$NAME" mariadb -h127.0.0.1 --protocol=tcp -uroot -p"$PW" -e 'SELECT 1' >/dev/null 2>&1 && break
  [ "$i" -eq 60 ] && { echo "FAIL: scratch database did not start" >&2; exit 1; }
  sleep 2
done

echo "Restoring into a scratch database..."
gzip -dc "$DUMP" | docker exec -i "$NAME" mariadb -uroot -p"$PW" verify

q() { docker exec "$NAME" mariadb -uroot -p"$PW" verify -N -e "$1"; }

# Is this even a NOAgenda database? Say so clearly instead of failing on a raw SQL error.
missing=""
for t in users nodes migrations comments user_sessions; do
  [ "$(q "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='verify' AND table_name='$t'")" = "1" ] || missing="$missing $t"
done
if [ -n "$missing" ]; then
  echo "FAIL: this does not look like a NOAgenda database (missing tables:$missing)"
  exit 1
fi

tables="$(q "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='verify'")"
users="$(q 'SELECT COUNT(*) FROM users')"
nodes="$(q 'SELECT COUNT(*) FROM nodes')"
migs="$(q 'SELECT COUNT(*) FROM migrations')"
latest="$(q 'SELECT name FROM migrations ORDER BY id DESC LIMIT 1')"
newest_user="$(q 'SELECT IFNULL(MAX(createdAt), "none") FROM users')"

echo "  tables: $tables | users: $users | projects+tasks: $nodes | migrations applied: $migs (latest: $latest)"
echo "  newest account created: $newest_user"
# Secrets at rest: the backup holds them encrypted with SECRETS_KEY (not included). Older dumps may hold plain text.
secrets_enc="$(q "SELECT COUNT(*) FROM webhook WHERE secret LIKE 'enc:%'")"
secrets_plain="$(q "SELECT COUNT(*) FROM webhook WHERE secret IS NOT NULL AND secret <> '' AND secret NOT LIKE 'enc:%'")"
echo "  webhook secrets: $secrets_enc encrypted (need SECRETS_KEY, kept outside this backup), $secrets_plain plain text"
[ "$secrets_plain" -eq 0 ] || echo "  WARN: $secrets_plain webhook secret(s) in plain text: taken before the encryption migration ran?"

status=0
uploads="$(dirname "$DUMP")/$(basename "$DUMP" | sed -E 's/^db-/uploads-/; s/\.sql\.gz$/.tar.gz/')"
if [ ! -f "$uploads" ]; then echo "  WARN: no uploads archive next to it ($(basename "$uploads"))"
elif files="$(tar -tzf "$uploads" 2>/dev/null)"; then echo "  uploads archive: $(grep -vc '/$' <<< "$files") file(s), readable"
else echo "FAIL: the uploads archive is damaged: $uploads"; status=1; fi
[ "$tables" -ge 25 ] || { echo "FAIL: only $tables tables restored (expected 25+)"; status=1; }
[ "$migs" -ge 1 ] || { echo "FAIL: no migrations recorded: this does not look like a NOAgenda database"; status=1; }
[ "$status" -eq 0 ] && echo "OK: the backup restores cleanly." || echo "The backup is NOT usable."
exit $status
