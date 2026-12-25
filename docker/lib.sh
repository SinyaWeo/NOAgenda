# shellcheck shell=bash disable=SC2034 # its variables are for the scripts that source it
# Shared by the scripts in this directory (sourced, not run): which instance is meant, how its env file is read, and the
# lock that keeps a deploy, a backup and a restore from running at the same time.
#
# In: ENV_FILE (default docker/.env.production), COMPOSE_FILE, COMPOSE_PROJECT (default noagenda).
# Out of load_instance: PROJECT, INSTANCE, DOMAIN and the command array DC (docker compose for that instance).

# The one place backups go and are looked for, whichever script is asked.
DEFAULT_BACKUP_DIR=/var/backups/noagenda
EDGE_NETWORK=noagenda-edge

die() { echo "$*" >&2; exit 1; }

# env_val <file> <KEY>: the value as docker compose reads it (last one wins; quotes, inline comments). A `$` is NOT
# expanded: preflight.sh refuses values that compose would change.
env_val() {
  local v
  v="$(grep -E "^(export +)?$2=" "$1" | tail -1)" || true
  v="${v#*=}"; v="${v%$'\r'}"
  v="${v#"${v%%[![:space:]]*}"}"
  case "$v" in
    \"*) v="${v#\"}"; v="${v%%\"*}" ;;
    \'*) v="${v#\'}"; v="${v%%\'*}" ;;
    *)
      # Compose cuts at " #", but a value that is nothing except a comment IS the value for it.
      v="${v%%[[:space:]]#*}"
      v="${v%"${v##*[![:space:]]}"}" ;;
  esac
  printf '%s' "$v"
}

# set_env_val <file> <KEY> <value>: replaces the line or adds one, also when the file has no final newline.
set_env_val() {
  if grep -q "^$2=" "$1"; then
    sed -i "s|^$2=.*|$2=$3|" "$1"
  else
    if [ -s "$1" ] && [ -n "$(tail -c 1 "$1")" ]; then echo >> "$1"; fi
    echo "$2=$3" >> "$1"
  fi
}

load_instance() {
  ENV_FILE="${ENV_FILE:-$HERE/.env.production}"
  COMPOSE_FILE="${COMPOSE_FILE:-$HERE/docker-compose.prod.yml}"
  [ -f "$ENV_FILE" ] || die "No env file at $ENV_FILE (copy docker/.env.production.example, or set ENV_FILE)."
  ENV_FILE="$(realpath "$ENV_FILE")"
  export ENV_FILE COMPOSE_FILE
  # Compose prefers a variable exported in the shell to the env file. The file is what describes the instance.
  local key
  while read -r key; do
    case "$key" in PATH|HOME|DOCKER_*|COMPOSE_*) ;; *) unset "$key" ;; esac
  done < <(sed -nE 's/^(export +)?([A-Za-z_][A-Za-z0-9_]*)=.*/\2/p' "$ENV_FILE")
  unset IMAGE_TAG
  INSTANCE="$(env_val "$ENV_FILE" INSTANCE)"
  DOMAIN="$(env_val "$ENV_FILE" DOMAIN)"
  [[ "$INSTANCE" =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "INSTANCE in $ENV_FILE must be a short name: lowercase letters, digits, dashes."
  PROJECT="${COMPOSE_PROJECT:-${COMPOSE_PROJECT_NAME:-$(env_val "$ENV_FILE" COMPOSE_PROJECT_NAME)}}"
  PROJECT="${PROJECT:-noagenda}"
  DC=(docker compose -p "$PROJECT" -f "$COMPOSE_FILE" --env-file "$ENV_FILE")
}

# The INSTANCE a backend container was started with: its alias on the shared network is <INSTANCE>-backend.
# Nothing when the container is gone: another instance's may be replaced just now, which must not end this script.
container_instance() {
  { docker inspect -f "{{with index .NetworkSettings.Networks \"$EDGE_NETWORK\"}}{{range .Aliases}}{{println .}}{{end}}{{end}}" "$1" 2>/dev/null || true; } \
    | sed -n 's/-backend$//p' | head -1
}

# Refuses when the env file and the compose project belong to different instances: otherwise a forgotten
# COMPOSE_PROJECT would back up, overwrite or reset another instance.
check_target() {
  local id name project
  while read -r id project; do
    [ -n "$id" ] || continue
    name="$(container_instance "$id")"
    [ -n "$name" ] || continue
    if [ "$project" = "$PROJECT" ] && [ "$name" != "$INSTANCE" ]; then
      die "Refusing: compose project '$PROJECT' runs instance '$name', but $ENV_FILE is for '$INSTANCE'. Set COMPOSE_PROJECT and ENV_FILE to the same instance."
    elif [ "$project" != "$PROJECT" ] && [ "$name" = "$INSTANCE" ]; then
      die "Refusing: instance '$INSTANCE' ($ENV_FILE) runs in compose project '$project', not '$PROJECT'. Set COMPOSE_PROJECT=$project."
    fi
  done < <(docker ps -a --filter label=com.docker.compose.service=backend --filter label=com.docker.compose.oneoff=False \
    --filter "network=$EDGE_NETWORK" --format '{{.ID}} {{.Label "com.docker.compose.project"}}')
}

# One deploy, backup, restore or reset at a time on this host (a script called by another one shares its lock).
take_lock() {
  [ "${NOAGENDA_LOCK_HELD:-}" != 1 ] || return 0
  exec 9< "$HERE"
  if ! flock -n 9; then
    echo "Waiting for another NOAgenda deploy, backup or restore to finish..." >&2
    flock -w 3600 9 || die "Gave up waiting for the other script."
  fi
  export NOAGENDA_LOCK_HELD=1
}

ensure_backup_dir() {
  mkdir -p "$1" 2>/dev/null && [ -w "$1" ] && return 0
  die "Cannot write to the backup directory $1. Create it once: sudo install -d -m 700 -o $(id -un) $1"
}

# The time in the name of a backup, as a find pattern: "db-app-<time>" must not match those of an instance "app-2".
# (Look in the backup directory with find -H: it may be a link to a bigger disk.)
BACKUP_STAMP='[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]'

# prune_backups <dir> <days>: deletes this instance's backups older than that, and those from before the names had an instance
# in them. The newest complete one (database and files) always stays, and without a complete one nothing is deleted.
prune_backups() {
  local dir="$1" days="$2" db stamp newest=""
  while IFS= read -r db; do
    stamp="${db#"db-$INSTANCE-"}"; stamp="${stamp%.sql.gz}"
    if [ -f "$dir/uploads-$INSTANCE-$stamp.tar.gz" ]; then newest="$stamp"; fi
  done < <(find -H "$dir" -maxdepth 1 -type f -name "db-$INSTANCE-$BACKUP_STAMP.sql.gz" -printf '%f\n' | sort)
  [ -n "$newest" ] || return 0
  find -H "$dir" -maxdepth 1 -type f \( -name "db-$INSTANCE-$BACKUP_STAMP.sql.gz" -o -name "uploads-$INSTANCE-$BACKUP_STAMP.tar.gz" \
    -o -name "db-$BACKUP_STAMP.sql.gz" -o -name "uploads-$BACKUP_STAMP.tar.gz" \) -mtime +"$days" \
    ! -name "db-$INSTANCE-$newest.sql.gz" ! -name "uploads-$INSTANCE-$newest.tar.gz" -print -delete
}

# check_room <dir> <days>: ends the script when a backup would leave less than BACKUP_RESERVE_MB free on that disk, also after
# deleting the backups older than <days>. Expected are the size of the last dump and a quarter (without one: the size of the
# tables) and that of all uploaded files.
check_room() {
  local reserve="${BACKUP_RESERVE_MB:-1024}" free last dump files need pruned
  [[ "$reserve" =~ ^[0-9]+$ ]] || die "BACKUP_RESERVE_MB must be a number of megabytes, not '$reserve'."
  last="$(find -H "$1" -maxdepth 1 -name "db-$INSTANCE-$BACKUP_STAMP.sql.gz" -printf '%T@ %s\n' | sort -n | tail -1 | cut -d' ' -f2)"
  if [ -n "$last" ]; then dump=$((last * 5 / 4 / 1024))
  else dump="$(db_sql "SELECT COALESCE(CEIL(SUM(data_length) / 1024), 0) FROM information_schema.tables WHERE table_schema = DATABASE()")"; fi
  files="$(uploads_sh ro 'du -sk /app/uploads' < /dev/null | cut -f1)"
  need=$((dump + files))
  free="$(free_kb "$1")"
  if [ $((free - need)) -lt $((reserve * 1024)) ]; then
    pruned="$(prune_backups "$1" "$2")"
    if [ -n "$pruned" ]; then
      echo "Little room in $1: deleted backups older than $2 days first ($(wc -l <<< "$pruned") files)."
      free="$(free_kb "$1")"
    fi
  fi
  [ $((free - need)) -ge $((reserve * 1024)) ] || die "Not enough room for a backup in $1: $((free / 1024)) MB are free, it needs about $((need / 1024 + 1)) MB, and $reserve MB
must stay free, because a full disk stops the database. The app was not changed. Make room, keep fewer days (KEEP_DAYS) or use a
directory on another disk (BACKUP_DIR)."
}

free_kb() { df -Pk "$1" | awk 'NR == 2 { print $4 }'; }

# db_sql <statement>: runs it as root in the instance's database, plain rows on stdout.
db_sql() {
  # shellcheck disable=SC2016 # expanded inside the container
  "${DC[@]}" exec -T mariadb sh -c 'exec mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE" -N -e "$1"' sh "$1" < /dev/null
}
# db_table_count: how many tables the database has, in TABLES (0: it was never used). Ends the script when the database
# cannot say: "no answer" taken for "empty" would go on without the backup.
db_table_count() {
  TABLES="$(db_sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()")" || TABLES=""
  [[ "$TABLES" =~ ^[0-9]+$ ]] \
    || die "Cannot read the database of $INSTANCE, so it cannot be backed up. Nothing was changed. Does MYSQL_ROOT_PASSWORD still fit it?"
}

# uploads_sh <ro|rw> <shell command>: runs it with the uploads volume on /app/uploads, as the app's own user (node, 1000).
# It uses the database's image, which is always there, so it works whatever state the backend and its image are in.
uploads_sh() {
  local volume image mount
  volume="$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.docker.compose.volume=uploads)"
  image="$(docker inspect -f '{{.Image}}' "$("${DC[@]}" ps -q mariadb)")"
  if [ -n "$volume" ]; then mount=(-v "$volume:/app/uploads:$1")
  elif [ "$1" = ro ]; then mount=(--tmpfs /app/uploads) # nothing was ever uploaded
  else die "The uploads volume of $PROJECT does not exist: start the instance once first."; fi
  docker run --rm -i --network none --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
    "${mount[@]}" --entrypoint sh "$image" -c "$2"
}

# wait_healthy [seconds]: until the health checks of backend AND frontend pass.
wait_healthy() {
  local until=$((SECONDS + ${1:-180})) service id state all
  while :; do
    all=1
    for service in backend frontend; do
      id="$("${DC[@]}" ps -aq "$service" 2>/dev/null | head -1)"
      state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)"
      case "$state" in healthy|running) ;; *) all=0; UNHEALTHY="$service" ;; esac
    done
    [ "$all" = 0 ] || return 0
    [ "$SECONDS" -lt "$until" ] || return 1
    sleep 2
  done
}
