#!/usr/bin/env bash
# Back up the database and uploaded files of one instance: db-<INSTANCE>-<time>.sql.gz + uploads-<INSTANCE>-<time>.tar.gz.
#
#   docker/backup.sh [backup_dir]       # default: $BACKUP_DIR, else /var/backups/noagenda
#
# Env: ENV_FILE (default docker/.env.production), COMPOSE_FILE, COMPOSE_PROJECT,
#      KEEP_DAYS (default 14; older backups of this instance are deleted).
#      BACKUP_RESERVE_MB  free space that must be left afterwards (default 1024): a full disk stops the database, so
#                       a backup that does not fit is not started.
#      BACKUP_RCLONE_REMOTE  optional rclone destination for an off-server copy (e.g. b2:bucket/noagenda).
#                       Remote retention is yours to set (bucket lifecycle rule); KEEP_DAYS only prunes local files.
#      BACKUP_PING_URL  optional "dead man's switch" (healthchecks.io, Uptime Kuma, ...): GET <url> after a
#                       successful backup and <url>/fail after a failed one. If the pings stop, you are
#                       alerted that backups are no longer running.
# Cron example (daily 03:15):  15 3 * * * /opt/noagenda/docker/backup.sh
# Several instances can use the same directory and the same minute: names differ, and the runs wait for each other.
#
# The dump does NOT contain SECRETS_KEY (it lives in the env file), so the webhook secrets in it are unreadable on
# their own. Keep a copy of docker/.env.production apart from these backups: a restore needs the same key.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"

db=""; up=""
ping() { [ -z "${BACKUP_PING_URL:-}" ] || curl -fsS -m 10 --retry 3 -o /dev/null "$BACKUP_PING_URL$1" || true; }
finish() {
  local status=$?
  [ -z "$db" ] || rm -f "$db.part" "$up.part"
  if [ "$status" -eq 0 ]; then ping ""; else echo "BACKUP FAILED" >&2; ping /fail; fi
}
trap finish EXIT

load_instance
BACKUP_DIR="${1:-${BACKUP_DIR:-$DEFAULT_BACKUP_DIR}}"
KEEP_DAYS="${KEEP_DAYS:-14}"
umask 077
ensure_backup_dir "$BACKUP_DIR"
check_target
take_lock
[ -n "$("${DC[@]}" ps -q mariadb)" ] || die "The database of $INSTANCE (project $PROJECT) is not running."

check_room "$BACKUP_DIR"

ts="$(date +%Y%m%d-%H%M%S)"
while [ -e "$BACKUP_DIR/db-$INSTANCE-$ts.sql.gz" ]; do sleep 1; ts="$(date +%Y%m%d-%H%M%S)"; done
db="$BACKUP_DIR/db-$INSTANCE-$ts.sql.gz"
up="$BACKUP_DIR/uploads-$INSTANCE-$ts.tar.gz"

# --single-transaction = consistent snapshot without locking the app.
# shellcheck disable=SC2016 # expanded inside the container
"${DC[@]}" exec -T mariadb sh -c \
  'exec mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction --routines --events "$MARIADB_DATABASE"' < /dev/null \
  | gzip > "$db.part"
# Not through the backend: the backup (and so a deploy, which backs up first) must also work while the backend is down,
# restart-looping or its image is gone. tar's status 1 only means that a file changed while it was being read.
uploads_sh ro 'tar -C /app -czf - uploads || [ $? -eq 1 ]' < /dev/null > "$up.part"

# Only keep a backup that is complete.
gzip -t "$db.part"
tar -tzf "$up.part" >/dev/null
[ "$(gzip -dc "$db.part" | grep -c '^CREATE TABLE')" -gt 0 ] || die "The dump has no tables."
[[ "$(gzip -dc "$db.part" | tail -n 3)" == *"-- Dump completed"* ]] || die "The dump is cut off."
mv "$db.part" "$db"; mv "$up.part" "$up"

# Optional off-server copy (a backup that lives only on the server dies with it). Needs rclone configured
# for the remote, e.g. BACKUP_RCLONE_REMOTE=b2:my-bucket/noagenda. A failure here triggers the /fail ping.
if [ -n "${BACKUP_RCLONE_REMOTE:-}" ]; then
  rclone copy "$db" "$BACKUP_RCLONE_REMOTE"
  rclone copy "$up" "$BACKUP_RCLONE_REMOTE"
fi

# This instance's old backups, and those from before the names had an instance in them.
stamp='[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]'
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name "db-$INSTANCE-$stamp.sql.gz" -o -name "uploads-$INSTANCE-$stamp.tar.gz" \
  -o -name "db-$stamp.sql.gz" -o -name "uploads-$stamp.tar.gz" \) -mtime +"$KEEP_DAYS" -delete
echo "Backup written: $db ($(du -h "$db" | cut -f1)), $up ($(du -h "$up" | cut -f1))"
