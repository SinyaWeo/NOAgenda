#!/usr/bin/env bash
# Restore a backup made by backup.sh. REPLACES the instance's current database (and uploads, if given).
#
#   docker/restore.sh <db-*.sql.gz> [uploads-*.tar.gz]
#
# Env: ENV_FILE, COMPOSE_FILE, COMPOSE_PROJECT (which instance), ASSUME_YES=1 (skip the prompt),
#      OTHER_INSTANCE=1 (allow a backup whose name says it is from another instance),
#      BACKUP_DIR (default /var/backups/noagenda): the current state is backed up there first, and put back if the restore
#      fails half way. SKIP_BACKUP=1 leaves that out, e.g. when the current database is too broken to dump.
#
# The database is emptied first, so tables that a newer release added do not stay behind and block it later.
#
# Secrets in the database (webhook URLs and signing secrets, 2FA secrets, plugin credentials) are encrypted with SECRETS_KEY, which is not in the backup.
# The env file must hold the key that was in use when the backup was taken (after a rotation: still list the old
# key, then run reencrypt-secrets.js). Otherwise those secrets cannot be read: webhooks fail to load and 2FA codes
# are refused until the key is put back (or the webhooks are re-created and 2FA is set up again).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
DB_DUMP="${1:?usage: restore.sh <db-*.sql.gz> [uploads-*.tar.gz]}"
UPLOADS="${2:-}"
load_instance
BACKUP_DIR="${BACKUP_DIR:-$DEFAULT_BACKUP_DIR}"

# Check everything that can be checked while nothing has been touched yet.
[ -f "$DB_DUMP" ] || die "No such file: $DB_DUMP"
gzip -t "$DB_DUMP" || die "Not a valid gzip file: $DB_DUMP"
[ "$(gzip -dc "$DB_DUMP" | grep -c '^CREATE TABLE')" -gt 0 ] || die "Not a database backup (no tables in it): $DB_DUMP"
if [ -n "$UPLOADS" ]; then
  [ -f "$UPLOADS" ] || die "No such file: $UPLOADS"
  members="$(tar -tzf "$UPLOADS")" || die "Not a valid tar.gz file: $UPLOADS"
  ! grep -qvE '^uploads(/|$)' <<< "$members" || die "Not an uploads backup (it holds other paths): $UPLOADS"
fi
check_target
[ -n "$("${DC[@]}" ps -q mariadb)" ] || die "The database of $INSTANCE (project $PROJECT) is not running. Start it: ${DC[*]} up -d mariadb"
for file in "$DB_DUMP" "$UPLOADS"; do
  from="$(basename "$file" | sed -nE 's/^(db|uploads)-(.+)-[0-9]{8}-[0-9]{6}\..*/\2/p')"
  if [ -n "$from" ] && [ "$from" != "$INSTANCE" ] && [ "${OTHER_INSTANCE:-}" != 1 ]; then
    die "Refusing: $(basename "$file") is a backup of '$from', and this would restore it into '$INSTANCE'. Set OTHER_INSTANCE=1 if you mean it."
  fi
done

if [ "${ASSUME_YES:-}" != 1 ]; then
  echo "This REPLACES the current database${UPLOADS:+ and uploads} of instance '$INSTANCE' ($DOMAIN, project $PROJECT) with $(basename "$DB_DUMP")."
  read -r -p "Type the instance name to continue: " answer
  [ "$answer" = "$INSTANCE" ] || die "aborted"
fi
take_lock

safety_db=""; safety_up=""
if [ "${SKIP_BACKUP:-}" != 1 ]; then
  "${DC[@]}" up -d --no-build --no-recreate --wait mariadb || die "The database of $INSTANCE is not healthy. Nothing was restored."
  db_table_count
fi
if [ "${SKIP_BACKUP:-}" != 1 ] && [ "$TABLES" -gt 0 ]; then
  echo "== backing up the current state first"
  # Keeps every old file: the one being restored may be older than KEEP_DAYS.
  KEEP_DAYS=36500 BACKUP_PING_URL="" BACKUP_RCLONE_REMOTE="" "$HERE/backup.sh" "$BACKUP_DIR" \
    || die "Nothing was restored. If the current database cannot be dumped any more, set SKIP_BACKUP=1."
  safety_db="$(find -H "$BACKUP_DIR" -maxdepth 1 -name "db-$INSTANCE-$BACKUP_STAMP.sql.gz" -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2-)"
  safety_up="${safety_db/\/db-$INSTANCE-//uploads-$INSTANCE-}"; safety_up="${safety_up%.sql.gz}.tar.gz"
fi

load_db() {
  # shellcheck disable=SC2016 # expanded inside the container
  gzip -dc "$1" | "${DC[@]}" exec -T mariadb sh -c '
    db="$MARIADB_DATABASE"; sql() { mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" "$@"; }
    how=$(sql -N -e "SELECT CONCAT(\"CHARACTER SET \", default_character_set_name, \" COLLATE \", default_collation_name)
      FROM information_schema.schemata WHERE schema_name = \"$db\"" < /dev/null) || exit 1
    sql -e "DROP DATABASE IF EXISTS \`$db\`; CREATE DATABASE \`$db\` $how" < /dev/null || exit 1
    exec mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" "$db"'
}
# Runs as the image's own user (node), who owns the volume. `find -delete` also removes dotfiles.
load_uploads() { uploads_sh rw 'find /app/uploads -mindepth 1 -delete && tar -C /app --no-same-owner --no-overwrite-dir -xzf -' < "$1"; }

touched_db=0; touched_up=0; done=0
finish() {
  local status=$?
  [ "$done" = 0 ] || exit "$status"
  trap - EXIT
  if [ "$touched_db" = 1 ]; then
    echo "THE RESTORE FAILED half way." >&2
    if [ -z "$safety_db" ]; then
      echo "There is no backup of the earlier state to put back, so $INSTANCE stays stopped. Restore a good backup." >&2; exit 1
    fi
    echo "Putting the earlier state back..." >&2
    if ! load_db "$safety_db" || { [ "$touched_up" = 1 ] && ! load_uploads "$safety_up"; }; then
      echo "That failed too: $INSTANCE stays stopped. The earlier state is in $safety_db" >&2; exit 1
    fi
  fi
  "${DC[@]}" start backend frontend >&2 || true
  echo "$INSTANCE runs again with the data it had before." >&2
  exit 1
}
trap finish EXIT

"${DC[@]}" stop backend frontend
touched_db=1
load_db "$DB_DUMP"
if [ -n "$UPLOADS" ]; then
  touched_up=1
  load_uploads "$UPLOADS"
fi
done=1
"${DC[@]}" start backend frontend
wait_healthy "${HEALTH_TIMEOUT:-180}" \
  || die "The backup is restored, but $INSTANCE is not healthy yet ($UNHEALTHY). An older backup may still be migrating: ${DC[*]} logs -f backend"
echo "Restore complete: $INSTANCE is running."
[ -z "$safety_db" ] || echo "The state before it is in $safety_db"
echo "Note: stored secrets need the SECRETS_KEY that was in use when this backup was taken (see DEPLOYMENT.md)."
