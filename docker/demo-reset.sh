#!/usr/bin/env bash
# Reset the public demo instance to its default example data (run nightly from cron or a systemd timer).
#
#   0 0 * * *  ENV_FILE=/opt/noagenda/docker/demo.env COMPOSE_PROJECT=noagenda-demo /opt/noagenda/docker/demo-reset.sh
#
# Env: ENV_FILE (default docker/.env.demo), COMPOSE_FILE, COMPOSE_PROJECT (default noagenda-demo).
# Empties the whole database and re-creates the example users and their data (seed --reset), deletes uploaded files.
# Never point this at the real instance: it deletes data. It refuses unless DEMO_MODE=true is set in the env file AND
# in the running backend, and both are the same instance.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
ENV_FILE="${ENV_FILE:-$HERE/.env.demo}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-noagenda-demo}"
load_instance

[ "$(env_val "$ENV_FILE" DEMO_MODE)" = true ] || { echo "Refusing: DEMO_MODE=true is not set in $ENV_FILE" >&2; exit 2; }
check_target
[ "$("${DC[@]}" exec -T backend printenv DEMO_MODE < /dev/null)" = true ] \
  || { echo "Refusing: the running backend of $PROJECT is not a demo (DEMO_MODE is not true in it)" >&2; exit 2; }
take_lock

"${DC[@]}" exec -T -e ALLOW_DEMO_SEED=true backend node dist/scripts/seed.js --reset < /dev/null
# Uploaded attachments and avatars (the seed has none); keep the directory itself.
"${DC[@]}" exec -T backend sh -c 'find /app/uploads -mindepth 1 -delete; mkdir -p /app/uploads/avatars' < /dev/null
echo "Demo reset: $(date -Is)"
