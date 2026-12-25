#!/usr/bin/env bash
# Runs the real docker/*.sh scripts against throwaway instances: deploy, roll back, back up, verify, restore, reset the demo.
#
#   docker/tests/deploy-scripts.sh              # builds both images first (or give BACKEND_IMAGE and FRONTEND_IMAGE)
#   ONLY="t_restore t_two" docker/tests/deploy-scripts.sh      # some of the tests
#   KEEP=1 ...                                   # leave the containers and the work directory for a look
#
# Needs Docker and free ports 15005 (a local registry), 18080 and 18443 (127.0.0.1). It works on a copy of docker/, in
# compose projects named noatest-*, and removes what it made. It creates the network `noagenda-edge`, so it refuses to run on a
# host where that exists: never run it on a server.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if docker network inspect noagenda-edge >/dev/null 2>&1; then
  echo "The network noagenda-edge exists: instances run on this host. Not testing here." >&2; exit 2
fi
W="$(mktemp -d)" || exit 1
D="$W/docker"; REG=127.0.0.1:15005

cleanup() {
  [ "${KEEP:-}" = 1 ] && { echo "Kept: $W and the noatest-* projects"; return; }
  docker ps -aq --filter name=noatest- | xargs -r docker rm -fv >/dev/null
  docker volume ls -q --filter name=noatest- | xargs -r docker volume rm >/dev/null
  { docker network ls -q --filter name=noatest-; docker network ls -q --filter name='^noagenda-edge$'; } | xargs -r docker network rm >/dev/null
  docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E "^($REG/|noatest/)" | xargs -r docker rmi >/dev/null 2>&1
  rm -rf "${W:?}"
}
trap cleanup EXIT

# ---------------------------------------------------------------------------------------------- helpers
ok() { echo "ok    $1"; }
bad() { echo "FAIL  $1"; [ -z "${2:-}" ] || printf '%s\n' "$2" | tail -25 | sed 's/^/      | /'; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')" "${4:-}"; fi; }
has() { if grep -qE -- "$3" <<< "$2"; then ok "$1"; else bad "$1 (no '$3')" "$2"; fi; }

envf() { echo "$W/env/$1.env"; }
# run <instance> <script> [args]: the script as an operator would call it; output in $out, exit code in $code.
run() {
  local n=$1 s=$2; shift 2
  out="$(COMPOSE_PROJECT="${PROJECT:-noatest-$n}" ENV_FILE="$(envf "$n")" BACKUP_DIR="${BK:-$W/bk/$n}" HEALTH_TIMEOUT="${HT:-90}" "$D/$s" "$@" 2>&1)"
  code=$?
}
dc() { local n=$1; shift; docker compose -p "noatest-$n" -f "$D/docker-compose.prod.yml" --env-file "$(envf "$n")" "$@" 2>/dev/null; }
sql() { dc "$1" exec -T mariadb mariadb -uroot -ptest-root-password noagenda -N -e "$2" < /dev/null; }
app() { dc "$1" exec -T backend wget -qO- http://127.0.0.1:3000/health < /dev/null 2>/dev/null | grep -o '"ok"' || echo down; }
tag() { grep '^IMAGE_TAG=' "$(envf "$1")" | cut -d= -f2; }
backup_of() { find "$W/bk/$1" -name "$2-*" | sort | tail -1; } # backup_of <instance> db|uploads
# push <instance> <backend variant> <frontend variant> <tag>
push() {
  docker tag "noatest/backend:$2" "$REG/$1-backend:$4"; docker push -q "$REG/$1-backend:$4" >/dev/null
  docker tag "noatest/frontend:$3" "$REG/$1-frontend:$4"; docker push -q "$REG/$1-frontend:$4" >/dev/null
}
make() { # make <instance> [extra env lines]
  cat > "$(envf "$1")" <<V
DOMAIN=$1.test.invalid
INSTANCE=$1
MYSQL_ROOT_PASSWORD=test-root-password
MYSQL_PASSWORD=test-app-password-1
JWT_SECRET=$(openssl rand -hex 32)
SECRETS_KEY=$(openssl rand -base64 32)
IMAGE_REPO=$REG/$1
MARIADB_BUFFER_POOL=64M
${2:-}
V
  push "$1" v1 v1 v1
}
edge() { EDGE_ENV_FILE="$W/env/.env.edge" EDGE_PROJECT=noatest-edge "$D/edge.sh" "$@" 2>&1; }

# ---------------------------------------------------------------------------------------------- the tests
t_tags() { # latest, a typo, a dead backend, a dead web UI
  make tags 'USER_STORAGE_QUOTA_MB=7'
  push tags v1 v1 latest
  run tags deploy.sh; check "tags: first deploy, default tag" "$code" 0 "$out"
  check "tags: a setting in the env file reaches the backend" "$(dc tags exec -T backend printenv USER_STORAGE_QUOTA_MB)" 7
  push tags crash v1 latest
  run tags deploy.sh; check "tags: an image that cannot start is refused" "$code" 1 "$out"
  check "tags: ... and the app never stopped" "$(app tags)" '"ok"'
  push tags sick v1 latest # answers about migrations, but never gets healthy
  HT=25 run tags deploy.sh; check "tags: an unhealthy 'latest' fails" "$code" 1 "$out"
  has "tags: ... and says it went back" "$out" '^Rolled back: tags runs'
  check "tags: ... and the earlier 'latest' runs again" "$(app tags)" '"ok"'
  push tags v1 dead latest
  HT=25 run tags deploy.sh; check "tags: a web UI that does not start fails the deploy" "$code" 1 "$out"
  check "tags: ... and the earlier web UI runs again" "$(docker inspect -f '{{.State.Health.Status}}' noatest-tags-frontend-1)" healthy
  local before; before="$(tag tags)"
  run tags deploy.sh v1x; check "tags: a tag that does not exist fails" "$code" 1 "$out"
  check "tags: ... and is not kept" "$(tag tags)" "$before"
  run tags backup.sh; check "tags: ... and backups go on" "$code" 0 "$out"
  before="$(find "$W/bk/tags" -type f | sort)"
  BACKUP_RESERVE_MB=99999999 run tags backup.sh; check "tags: a backup that would fill the disk is not made" "$code" 1 "$out"
  has "tags: ... and it says how much room is missing" "$out" 'Not enough room .* MB are free, it needs about [0-9]+ MB'
  # What is there when room is short: expired ones go first, but never the newest complete one, nor another instance's.
  local old="$W/bk/tags/db-tags-20250101-030000.sql.gz" other="$W/bk/tags/db-tags-2-20250101-030000.sql.gz"
  touch -d '400 days ago' "$old" "$W/bk/tags/uploads-tags-20250101-030000.tar.gz" "$other"
  find "$W/bk/tags" -type f -exec touch -d '400 days ago' {} +
  local newest; newest="$(find "$W/bk/tags" -name 'db-tags-*.sql.gz' ! -name '*20250101*' | sort | tail -1)"
  ln -s "$W/bk/tags" "$W/bk/link-tags" # the directory may be a link to a bigger disk
  BK="$W/bk/link-tags" BACKUP_RESERVE_MB=99999999 run tags backup.sh
  has "tags: ... after deleting expired backups to make room" "$out" 'deleted backups older than 14 days first'
  check "tags: ... these, not the newest complete one or another instance's" \
    "$([ -e "$old" ] && echo old) $([ -e "$other" ] && echo other) $([ -s "$newest" ] && echo newest) $(find "$W/bk/tags" -name 'uploads-*' | wc -l)" " other newest 1"
  rm -f "$other"
  before="$(find "$W/bk/tags" -type f | sort)"
  BACKUP_RESERVE_MB=99999999 run tags deploy.sh v1; check "tags: ... nor does a deploy go on without one" "$code" 1 "$out"
  check "tags: ... and nothing changed" "$(find "$W/bk/tags" -type f | sort) $(app tags)" "$before \"ok\""
}

t_images() { # old commit images are cleaned up, the one in use is not
  local t; make images
  for t in aaaaaaaaaaaa bbbbbbbbbbbb cccccccccccc; do
    push images "$([ "$t" = bbbbbbbbbbbb ] && echo v2 || echo v1)" v1 "$t"
    run images deploy.sh "$t"; check "images: deploy $t" "$code" 0 "$out"
  done
  check "images: only the commit image in use stays" "$(docker image ls --format '{{.Tag}}' "$REG/images-backend" | grep -E '^[abc]{12}$')" cccccccccccc
}

t_migrate() { # a slow migration, a failing one, and the way back
  make migrate; run migrate deploy.sh v1
  sql migrate "INSERT INTO quotes (text, author) VALUES ('mine', 'x')"
  push migrate slow v1 slow
  HT=20 run migrate deploy.sh slow; check "migrate: a migration may take longer than the health check" "$code" 0 "$out"
  check "migrate: ... and is complete" "$(sql migrate "SHOW TABLES LIKE 'test_slow%'" | wc -l)" 2
  push migrate broken v1 broken
  run migrate deploy.sh broken; check "migrate: a failing migration fails the deploy" "$code" 1 "$out"
  check "migrate: ... the version before it runs" "$(app migrate)" '"ok"'
  check "migrate: ... under its own tag" "$(tag migrate)" slow
  has "migrate: ... and it says what to restore" "$out" "restore.sh $W/bk/migrate/db-migrate-"
  has "migrate: ... and to try signing in" "$out" 'sign in to migrate now'
  check "migrate: ... half a migration is left" "$(sql migrate "SHOW TABLES LIKE 'test_broken'")" test_broken
  ASSUME_YES=1 run migrate restore.sh "$(sed -nE 's/.*restore\.sh (\/.*\.gz)$/\1/p' <<< "$out")"; check "migrate: that restore works" "$code" 0 "$out"
  check "migrate: ... removes what the release added" "$(sql migrate "SHOW TABLES LIKE 'test_broken'")" ""
  check "migrate: ... keeps the data" "$(sql migrate "SELECT COUNT(*) FROM quotes WHERE text = 'mine'")" 1
  push migrate fixed v1 fixed
  run migrate deploy.sh fixed; check "migrate: and the corrected release can be deployed" "$code" 0 "$out"
}

t_restore() { # what a restore refuses, and what it does when it breaks half way
  make restore; run restore deploy.sh v1
  dc restore exec -T backend sh -c 'echo one > /app/uploads/a.txt'
  sql restore "INSERT INTO quotes (text, author) VALUES ('early', 'x')"
  run restore backup.sh
  local db up late="SELECT COUNT(*) FROM quotes WHERE text = 'late'"
  db="$(backup_of restore db)"; up="$(backup_of restore uploads)"
  run restore verify-backup.sh "$db"; check "restore: verify-backup accepts the backup" "$code" 0 "$out"
  has "restore: ... and reads the uploads" "$out" '1 file\(s\), readable'
  sql restore "INSERT INTO quotes (text, author) VALUES ('late', 'x')"
  dc restore exec -T backend sh -c 'echo two > /app/uploads/b.txt'

  ASSUME_YES=1 run restore restore.sh "$db" "$up.typo"; check "restore: a wrong uploads path is refused" "$code" 1 "$out"
  head -c 100 "$up" > "$W/cut.tar.gz"
  ASSUME_YES=1 run restore restore.sh "$db" "$W/cut.tar.gz"; check "restore: a damaged uploads archive is refused" "$code" 1 "$out"
  cp "$db" "$W/db-other-20260101-000000.sql.gz"
  ASSUME_YES=1 run restore restore.sh "$W/db-other-20260101-000000.sql.gz"; check "restore: another instance's backup is refused" "$code" 1 "$out"
  out="$(echo yes | COMPOSE_PROJECT=noatest-restore ENV_FILE="$(envf restore)" "$D/restore.sh" "$db" 2>&1)"
  has "restore: the prompt names the instance" "$out" "of instance 'restore' \(restore.test.invalid, project noatest-restore\)"
  check "restore: nothing was touched so far" "$(sql restore "$late") $(app restore)" '1 "ok"'

  { gzip -dc "$db" | head -n 200; echo 'THIS IS NOT SQL;'; } | gzip > "$W/broken.sql.gz"
  ln -s "$W/bk/restore" "$W/bk/link-restore"
  BK="$W/bk/link-restore" ASSUME_YES=1 run restore restore.sh "$W/broken.sql.gz"; check "restore: a dump that breaks half way fails" "$code" 1 "$out"
  check "restore: ... and the earlier state is put back" "$(sql restore "$late")" 1 "$out"

  ASSUME_YES=1 run restore restore.sh "$db" "$up"; check "restore: a good backup is restored" "$code" 0 "$out"
  check "restore: ... the database" "$(sql restore "$late") $(sql restore "SELECT COUNT(*) FROM quotes WHERE text = 'early'")" "0 1"
  check "restore: ... the uploads" "$(dc restore exec -T backend sh -c 'cd /app/uploads && ls *.txt')" a.txt
  dc restore exec -T backend sh -c 'echo x > /app/uploads/new.txt'; check "restore: ... which the app can still write to" "$?" 0
  check "restore: ... and the app runs" "$(app restore)" '"ok"'
  dc restore stop backend; run restore backup.sh; check "restore: a backup works while the backend is down" "$code" 0 "$out"
  check "restore: no half-written files are left" "$(find "$W/bk/restore" -name '*.part')" ""
}

t_unread() { # a database that cannot be asked is not an empty one
  local dumps="find $W/bk/unread -name db-*.gz" db tag
  make unread; run unread deploy.sh v1; check "unread: first deploy, nothing to back up" "$code $($dumps 2>/dev/null | wc -l)" "0 0" "$out"
  sql unread "INSERT INTO quotes (text, author) VALUES ('mine', 'x')"
  dc unread stop
  run unread deploy.sh v1; check "unread: a stopped database is started and backed up" "$code $($dumps | wc -l)" "0 1" "$out"
  check "unread: ... with its data" "$(gzip -dc "$(backup_of unread db)" | grep -c "'mine'")" 1

  # The container gets a root password the data does not have.
  sed -i 's/^MYSQL_ROOT_PASSWORD=.*/MYSQL_ROOT_PASSWORD=another-root-password/' "$(envf unread)"
  dc unread up -d --no-build mariadb; tag="$(tag unread)"; push unread v2 v1 v2
  run unread deploy.sh v2; check "unread: a deploy without a backup is refused" "$code" 1 "$out"
  has "unread: ... and says why" "$out" '^(Cannot read the database|The database) of unread'
  check "unread: ... before anything was changed" "$(tag unread) $($dumps | wc -l)" "$tag 1"
  db="$(backup_of unread db)"
  ASSUME_YES=1 run unread restore.sh "$db"; check "unread: so is a restore" "$code" 1 "$out"
  check "unread: ... and nothing was dropped" "$(dc unread exec -T mariadb mariadb -unoagenda -ptest-app-password-1 noagenda -N -e "SELECT COUNT(*) FROM quotes WHERE text = 'mine'" < /dev/null)" 1
}

t_two() { # two instances side by side; pointing a script at the wrong one
  make twoa; make twob
  run twoa deploy.sh v1; check "two: first instance" "$code" 0 "$out"
  run twob deploy.sh v1; check "two: second instance" "$code" 0 "$out"
  dc twoa exec -T backend sh -c 'echo real > /app/uploads/real.txt'
  # Another instance's container is replaced between being listed and being looked at.
  mkdir -p "$W/gone"
  printf '#!/bin/bash\n"%s" "$@" || exit\n[[ "$*" != "ps -a --filter label=com.docker.compose.service=backend "* ]] || echo "feedfeedfeed noatest-gone"\n' "$(command -v docker)" > "$W/gone/docker"
  chmod +x "$W/gone/docker"
  PATH="$W/gone:$PATH" run twoa backup.sh; check "two: a container that disappears meanwhile does not end a backup" "$code" 0 "$out"
  has "two: the web server asks its own API" "$(docker inspect -f '{{.Config.Env}}' noatest-twoa-frontend-1)" 'API_INTERNAL_URL=http://twoa-backend:3000'
  check "two: ... by a name only its own backend has" "$(docker network inspect noagenda-edge -f '{{range .Containers}}{{println .Name}}{{end}}' \
    | grep -- '-backend-1$' | xargs docker inspect -f '{{index .NetworkSettings.Networks "noagenda-edge" "Aliases"}}' | grep -c twoa-backend)" 1

  mkdir "$W/bk/shared"
  (BK="$W/bk/shared" run twoa backup.sh; exit "$code") &
  local p=$! first
  BK="$W/bk/shared" run twob backup.sh; wait "$p"; first=$?
  check "two: backups at the same moment both succeed" "$first $code" "0 0" "$out"
  check "two: ... in files of their own" "$(find "$W/bk/shared" -name '*.gz' -printf '%f\n' | sed -E 's/-[0-9]{8}.*//' | sort | tr '\n' ' ')" "db-twoa db-twob uploads-twoa uploads-twob "
  ln -s "$W/bk/shared" "$W/bk/link-shared"
  out="$(BACKUP_DIR="$W/bk/link-shared" "$D/verify-backup.sh" 2>&1)"; code=$?
  check "two: verify-backup without a file checks every instance" "$code $(grep -c '^OK' <<< "$out")" "0 2" "$out"

  PROJECT=noatest-twoa run twob backup.sh; has "two: env file of one, project of the other: backup refused" "$out" "^Refusing: "
  PROJECT=noatest-twoa ASSUME_YES=1 run twob restore.sh "$(find "$W/bk/shared" -name 'db-twob*')"; has "two: ... restore refused" "$out" "^Refusing: "
  PROJECT=noatest-twoa run twob deploy.sh v1; has "two: ... deploy refused" "$out" "^Refusing: "
  sed 's/^INSTANCE=.*/INSTANCE=new/' "$(envf twob)" > "$(envf new)"
  PROJECT=noatest-twoa run new deploy.sh v1; has "two: a new instance cannot take over a project" "$out" "^Refusing: compose project 'noatest-twoa' runs instance 'twoa'"
  out="$(ENV_FILE="$(envf twob)" "$D/backup.sh" "$W/bk/shared" 2>&1)"; has "two: a forgotten COMPOSE_PROJECT is refused with the right one" "$out" 'Set COMPOSE_PROJECT=noatest-twob'

  cp "$(envf twoa)" "$(envf fake)"; echo DEMO_MODE=true >> "$(envf fake)"
  PROJECT=noatest-twoa run fake demo-reset.sh; check "two: demo-reset refuses an instance that is not a demo" "$code" 2 "$out"
  dc twoa exec -T -e ALLOW_DEMO_SEED=true backend node dist/scripts/seed.js --reset < /dev/null; check "two: ... and so does the seed itself" "$?" 2
  check "two: ... nothing was touched" "$(sql twoa "SELECT COUNT(*) FROM users") $(dc twoa exec -T backend cat /app/uploads/real.txt)" "0 real"
  echo DEMO_MODE=true >> "$(envf twob)"; run twob deploy.sh v1
  run twob demo-reset.sh; check "two: demo-reset fills a real demo" "$code $(sql twob "SELECT COUNT(*) FROM users")" "0 10" "$out"
  sql twob "INSERT INTO app_settings (\`key\`, value) VALUES ('appName', 'Renamed'); INSERT INTO users (username, email, password) VALUES ('left', 'left@example.test', 'x'); DELETE FROM quotes"
  run twob demo-reset.sh; check "two: ... and leaves nothing a visitor changed" "$code $(sql twob "SELECT (SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM app_settings), (SELECT COUNT(*) > 0 FROM quotes)" | tr '\t' ' ')" "0 10 0 1" "$out"
}

t_files() { # no instance needed: env file handling, pings, the backup directory, the proxy
  local e="$W/env/parse.txt" k compose mine=""
  # shellcheck source=../lib.sh
  . "$D/lib.sh"
  printf '%s\n' 'A=plain' 'B= spaced  # comment' 'C="double # kept" # comment' "D='pa\$word'" 'E=a#b' 'F=' 'G=     # only a comment' 'H=x=y=' 'A=last' > "$e"
  printf 'services:\n  s:\n    image: x\n    environment:\n' > "$W/parse.yml"
  for k in A B C D E F G H; do printf '      %s: "[${%s}]"\n' "$k" "$k" >> "$W/parse.yml"; mine+="[$(env_val "$e" "$k")]"$'\n'; done
  compose="$(docker compose -f "$W/parse.yml" --env-file "$e" config 2>/dev/null | grep -oE '\[.*\]' | sed 's/\$\$/$/g')"
  check "files: the scripts read an env file like compose does" "$mine" "$compose"$'\n'
  printf 'MYSQL_PASSWORD=abc' > "$e"; set_env_val "$e" IMAGE_TAG v9
  check "files: a missing final newline does no harm" "$(tr '\n' ' ' < "$e")" "MYSQL_PASSWORD=abc IMAGE_TAG=v9 "

  make files 'REGISTRATION_INVITE_CODE=     # openssl rand -hex 12'
  # shellcheck disable=SC2016 # literally
  echo 'SMTP_PASS=pa$word1' >> "$(envf files)"
  out="$("$D/preflight.sh" config "$(envf files)" 2>&1)"
  has "files: preflight finds a comment used as a value" "$out" 'FAIL.*REGISTRATION_INVITE_CODE is set to the comment'
  has "files: preflight finds a \$ that compose replaces" "$out" 'FAIL.*SMTP_PASS contains a \$'

  # Pings: a stub curl writes them down. The database of this instance does not run, so the backup fails.
  mkdir "$W/bin"; printf '#!/bin/sh\nfor a; do :; done; echo "$a" >> "%s/pings"\n' "$W" > "$W/bin/curl"; chmod +x "$W/bin/curl"
  PATH="$W/bin:$PATH" BACKUP_PING_URL=http://ping.invalid/x run files backup.sh
  check "files: a failed backup pings /fail" "$code $(cat "$W/pings" 2>/dev/null)" "1 http://ping.invalid/x/fail" "$out"
  if [ "$(id -u)" -ne 0 ]; then
    BK=/var/backups/noatest-none run files backup.sh
    has "files: a missing backup directory comes with the command to make it" "$out" 'sudo install -d -m 700'
  fi

  # As git does it: the file is replaced, not rewritten.
  sed 's/max_size 12MB/max_size 13MB/' "$D/Caddyfile" > "$D/new" && mv "$D/new" "$D/Caddyfile"
  out="$(edge reload)"; check "files: edge.sh reload" "$?" 0 "$out"
  has "files: ... loads a replaced Caddyfile" "$(docker exec noatest-edge-caddy-1 wget -qO- http://127.0.0.1:2019/config/)" '"max_size":13000000'
  cp "$D/Caddyfile" "$W/good"; echo 'nonsense {' >> "$D/Caddyfile"
  out="$(edge reload)"; check "files: ... refuses a broken one" "$?" 1 "$out"
  check "files: ... and keeps running" "$(docker inspect -f '{{.State.Health.Status}}' noatest-edge-caddy-1)" healthy
  cat "$W/good" > "$D/Caddyfile"
}

# ---------------------------------------------------------------------------------------------- set up
mkdir -p "$W/env" "$W/bk" "$W/sites" "$D" || exit 1
# Never the env files of a real instance.
tar -C "$ROOT/docker" --exclude='.env*' --exclude='*.env' --exclude='*.env.*' --exclude=instances --exclude='*.caddy' -cf - . | tar -C "$D" -xf - || exit 1
chmod 755 "$W" "$W/sites" "$D" # read by the proxy, which runs without special rights
printf 'http://x.test.invalid {\n\timport noagenda tags\n}\n' > "$W/sites/x.caddy"
printf 'BIND_ADDR=127.0.0.1\nHTTP_PORT=18080\nHTTPS_PORT=18443\nSITES_DIR=%s\n' "$W/sites" > "$W/env/.env.edge"

echo "== images"
if [ -z "${BACKEND_IMAGE:-}" ]; then
  BACKEND_IMAGE=noatest/backend:base; docker build -q -t "$BACKEND_IMAGE" "$ROOT/app/backend" >/dev/null || exit 1
fi
if [ -z "${FRONTEND_IMAGE:-}" ]; then
  FRONTEND_IMAGE=noatest/frontend:base; docker build -q --build-arg VITE_API_BASE=/api -t "$FRONTEND_IMAGE" "$ROOT/app/frontend" >/dev/null || exit 1
fi
docker tag "$BACKEND_IMAGE" noatest/backend:v1; docker tag "$FRONTEND_IMAGE" noatest/frontend:v1
# variant <image> <name> <Dockerfile lines>
variant() { printf 'FROM noatest/%s:v1\n%s\n' "$1" "$3" | docker build -q -t "noatest/$1:$2" - >/dev/null || exit 1; }
# migration <name> <number> <statement>...: a RUN line that adds a compiled migration
migration() {
  local name=$1 at=$2 body="" s; shift 2
  for s in "$@"; do body+="await q.query(\"$s\");"; done
  echo "RUN echo '\"use strict\";class $name$at{constructor(){this.name=\"$name$at\"}async up(q){$body}async down(){}}exports.$name$at=$name$at;' > dist/migrations/$at-$name.js"
}
SLOW="$(migration TestSlow 1899900000000 'CREATE TABLE test_slow1 (id int)' 'SELECT SLEEP(30)' 'CREATE TABLE test_slow2 (id int)')"
variant backend v2 'ENV TEST_VERSION=2'
variant backend slow "$SLOW"
variant backend broken "$SLOW
$(migration TestBroken 1899900000001 'CREATE TABLE test_broken (id int)' 'THIS IS NOT SQL')"
variant backend fixed "$SLOW
$(migration TestBroken 1899900000001 'CREATE TABLE test_broken (id int)')"
variant backend crash 'RUN echo "process.exit(1)" > dist/data-source.js && echo "process.exit(1)" > dist/main.js'
variant backend sick 'RUN echo "setInterval(() => {}, 1000)" > dist/main.js'
variant frontend dead 'CMD ["node", "-e", "process.exit(1)"]'

docker run -d --name noatest-registry -p "$REG:5000" registry:2 >/dev/null || exit 1
edge up || exit 1
until curl -fs "http://$REG/v2/" >/dev/null; do sleep 0.5; done

# ---------------------------------------------------------------------------------------------- run
# Side by side. Each test has its own copy of the scripts, because their lock is on that directory.
volumes() { docker volume ls -q --filter dangling=true | sort; }
volumes > "$W/volumes"
read -ra tests <<< "${ONLY:-t_tags t_images t_migrate t_restore t_unread t_two t_files}"
echo "== ${tests[*]}"
for t in "${tests[@]}"; do
  (
    if [ "$t" != t_files ]; then cp -R "$D" "$W/$t.docker"; D="$W/$t.docker"; fi
    "$t"
  ) > "$W/$t.out" 2>&1 &
done
wait
# Data left behind would be a readable copy of a backup.
check "all: no volume without a container is left" "$(volumes | comm -13 "$W/volumes" - | grep -v '^noatest-')" "" > "$W/last.out"
for t in "${tests[@]}" last; do cat "$W/$t.out"; done | tee "$W/all"
echo
echo "$(grep -c '^ok ' "$W/all") passed, $(grep -c '^FAIL ' "$W/all") failed"
! grep -q '^FAIL ' "$W/all" && grep -q '^ok ' "$W/all"
