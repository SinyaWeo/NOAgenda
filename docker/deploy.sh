#!/usr/bin/env bash
# Pull prebuilt images and restart the production stack (no building on the server).
#
#   docker/deploy.sh [image_tag]        # default: latest; CI tags every image with the commit SHA
#
# Env: ENV_FILE (default docker/.env.production), COMPOSE_FILE, COMPOSE_PROJECT (for a second instance on
# the same host, e.g. noagenda-demo), BACKUP_DIR (default /var/backups/noagenda), HEALTH_TIMEOUT (seconds to wait
# for the new version, default 180), UPDATE_DB=1 (also pull the current MariaDB image; do that every month or so).
#
# Order: pull, back up, run the database migrations (as their own step, however long they take), start, check. A tag
# that cannot be pulled or an image that cannot start changes nothing. If the new version does not become healthy, the
# images that ran before are started again, also when both are called `latest`. Migrations only go forward: when the
# release changed the schema, going back can need the pre-deploy backup (docker/restore.sh); the script says so.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
TAG="${1:-latest}"
[[ "$TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]] || die "Not an image tag: $TAG"
load_instance
BACKUP_DIR="${BACKUP_DIR:-$DEFAULT_BACKUP_DIR}"
REPO="$(env_val "$ENV_FILE" IMAGE_REPO)"; REPO="${REPO:-ghcr.io/sinyaweo/noagenda}"
PREVIOUS="previous-$INSTANCE" # local tag: the images this instance ran before the last deploy

# Instances are reached through the one shared Caddy, which owns this network.
docker network inspect "$EDGE_NETWORK" >/dev/null 2>&1 \
  || die "The shared proxy is not running. Start it once: docker/edge.sh up"
check_target
take_lock

new() { IMAGE_TAG="$TAG" "${DC[@]}" "$@"; }
typeorm() { new run --rm --no-deps -T --pull never backend node node_modules/typeorm/cli.js "$1" -d dist/data-source.js < /dev/null; }

echo "== $INSTANCE ($DOMAIN, project $PROJECT): deploying $TAG"
new pull backend frontend || die "Could not pull $REPO-{backend,frontend}:$TAG. Nothing was changed."
[ "${UPDATE_DB:-}" != 1 ] || "${DC[@]}" pull mariadb

# What runs now, to go back to. By image, not by tag: the tag in the env file may have moved (latest) or be wrong.
old_tag="$(env_val "$ENV_FILE" IMAGE_TAG)"
back_to=""
stale=()
for service in backend frontend; do
  id="$("${DC[@]}" ps -aq "$service" | head -1)"
  [ -n "$id" ] || { back_to=""; break; }
  image="$(docker inspect -f '{{.Image}}' "$id")"
  was="$(docker image inspect -f '{{.Id}}' "$REPO-$service:$PREVIOUS" 2>/dev/null || true)"
  [ -z "$was" ] || [ "$was" = "$image" ] || stale+=("$was")
  docker tag "$image" "$REPO-$service:$PREVIOUS" 2>/dev/null || { back_to=""; break; }
  back_to="$PREVIOUS"
done
# Prefer the real name of that version, if it still means the same images.
if [ -n "$back_to" ] && [ -n "$old_tag" ] && [ "$old_tag" != "$TAG" ]; then
  same=1
  for service in backend frontend; do
    [ "$(docker image inspect -f '{{.Id}}' "$REPO-$service:$old_tag" 2>/dev/null || true)" = \
      "$(docker image inspect -f '{{.Id}}' "$REPO-$service:$PREVIOUS")" ] || same=0
  done
  [ "$same" = 0 ] || back_to="$old_tag"
fi

# Back up before anything touches the data (a database without tables was never used).
backup=""
# As it is: a stopped database is started, but not replaced by a newer one before its data is safe.
"${DC[@]}" up -d --no-build --no-recreate --wait mariadb || die "The database of $INSTANCE does not start. Nothing was changed."
db_table_count
if [ "$TABLES" -gt 0 ]; then
  "$HERE/backup.sh" "$BACKUP_DIR"
  backup="$(find -H "$BACKUP_DIR" -maxdepth 1 -name "db-$INSTANCE-$BACKUP_STAMP.sql.gz" -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2-)"
fi
"${DC[@]}" up -d --no-build --wait mariadb

# Also proves that the new image starts and reaches the database, while the old version is still serving.
shown="$(typeorm migration:show)" \
  || die "The new version cannot start (see above). It was not deployed, and what was running before was left alone."
pending="$(grep -c '^ *\[ \]' <<< "$shown" || true)"

back() {
  local restore=""
  if [ "$pending" -gt 0 ]; then
    restore="The release has $pending database change(s), which going back does not undo."
    if [ -n "$back_to" ]; then
      restore+=" The health check does not notice when the earlier version
cannot work with them: sign in to $INSTANCE now and open a few pages."
      [ "$pending" -le 3 ] || restore+=" After so many changes that is quite possible: expect to restore."
    fi
    restore+="
If the earlier version misbehaves, and before trying this release again after a failed migration, restore the backup:
ENV_FILE=$ENV_FILE COMPOSE_PROJECT=$PROJECT docker/restore.sh ${backup:-<backup>}"
  fi
  if [ -z "$back_to" ]; then
    echo "There is no earlier version to go back to: $INSTANCE is NOT running." >&2
  else
    echo "Rolling back to: ${old_tag:-latest} (images tagged $back_to)" >&2
    set_env_val "$ENV_FILE" IMAGE_TAG "$back_to"
    if "${DC[@]}" up -d --no-build && wait_healthy "${HEALTH_TIMEOUT:-180}"; then
      echo "Rolled back: $INSTANCE runs the earlier version again." >&2
    else
      echo "THE ROLLBACK FAILED TOO: $INSTANCE is down (check: ${DC[*]} logs)." >&2
    fi
  fi
  [ -z "$restore" ] || echo "$restore" >&2
  exit 1
}

if [ "$pending" -gt 0 ]; then
  echo "== $pending database migration(s): the app is stopped until they are done"
  "${DC[@]}" stop backend
  typeorm migration:run || { echo "A migration failed (see above)." >&2; back; }
fi

set_env_val "$ENV_FILE" IMAGE_TAG "$TAG"
if ! "${DC[@]}" up -d --no-build --remove-orphans; then
  echo "The new version could not be started." >&2; back
fi
if ! wait_healthy "${HEALTH_TIMEOUT:-180}"; then
  echo "The new version is not healthy ($UNHEALTHY). Its last log lines:" >&2
  "${DC[@]}" logs --no-color --tail 20 "$UNHEALTHY" >&2 || true
  back
fi

# Old images of this app fill a small disk. Keep what any container uses, `latest` and each instance's previous version;
# everything else that CI tagged by commit can be pulled again. Other images on the host are not touched.
in_use="$(docker ps -a --format '{{.Image}}')"
for service in backend frontend; do
  while read -r ref; do
    [[ "$ref" =~ :[0-9a-f]{12}$ ]] || continue
    grep -qxF "$ref" <<< "$in_use" || docker rmi "$ref" >/dev/null 2>&1 || true
  done < <(docker image ls --format '{{.Repository}}:{{.Tag}}' "$REPO-$service")
done
for image in "${stale[@]+"${stale[@]}"}"; do docker rmi "$image" >/dev/null 2>&1 || true; done # refused while still used or tagged

caddy="$(docker ps -q --filter label=com.docker.compose.service=caddy --filter "network=$EDGE_NETWORK" | head -1)"
if [ -n "$caddy" ] && ! docker exec "$caddy" cat /etc/caddy/Caddyfile 2>/dev/null | cmp -s - "$HERE/Caddyfile"; then
  echo "NOTE: docker/Caddyfile has changed since the shared proxy started. Load it: docker/edge.sh reload"
fi
echo "Deployed tag: $TAG"
