#!/usr/bin/env bash
# The shared proxy (Caddy) in front of every instance on this host.
#
#   docker/edge.sh up         # start it (once per host), or apply a changed docker/.env.edge
#   docker/edge.sh reload     # after changing docker/sites/*.caddy or docker/Caddyfile (also by git pull)
#   docker/edge.sh update     # pull the current Caddy image and restart with it; do that every month or so
#
# `caddy reload` alone is not enough after a git pull: git replaces the Caddyfile, and the running container keeps seeing
# the old one. This checks the new configuration first and restarts the container only when it has to (1-2 seconds).
#
# Env: EDGE_ENV_FILE (default docker/.env.edge, optional), EDGE_PROJECT (default noagenda-edge).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EDGE_ENV_FILE="${EDGE_ENV_FILE:-$HERE/.env.edge}"
DC=(docker compose -p "${EDGE_PROJECT:-noagenda-edge}" -f "$HERE/docker-compose.edge.yml")
[ ! -f "$EDGE_ENV_FILE" ] || DC+=(--env-file "$EDGE_ENV_FILE")

case "${1:-}" in
  up) "${DC[@]}" up -d --wait ;;
  update) "${DC[@]}" pull caddy && "${DC[@]}" up -d --wait ;;
  reload)
    [ -n "$("${DC[@]}" ps -q caddy)" ] || { echo "The proxy is not running: docker/edge.sh up" >&2; exit 1; }
    "${DC[@]}" exec -T caddy caddy validate --config - --adapter caddyfile < "$HERE/Caddyfile" >/dev/null \
      || { echo "The configuration is not valid (see above). The proxy keeps running with the old one." >&2; exit 1; }
    if "${DC[@]}" exec -T caddy cat /etc/caddy/Caddyfile | cmp -s - "$HERE/Caddyfile"; then
      "${DC[@]}" exec -T caddy caddy reload --config /etc/caddy/Caddyfile
    else
      "${DC[@]}" up -d --wait --force-recreate caddy
    fi
    echo "The proxy runs with the current configuration." ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
