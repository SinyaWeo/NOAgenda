#!/usr/bin/env bash
# Build and start the PRODUCTION stack in an isolated project, run the real-browser test
# against it, and tear everything down again.
#
#   e2e/run.sh              # local or CI
#   KEEP=1 e2e/run.sh       # leave the stack running afterwards (https://localhost:8443)
#
# Needs: docker (+ compose plugin), node >= 20. First run downloads Chromium (~130 MB).
# Everything it creates (containers, volumes, images, a random secrets file) is removed
# at the end; screenshots of failures go to e2e/artifacts/.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
PROJECT="noagenda-e2e"
HTTPS_PORT="${HTTPS_PORT:-8443}"
WORK="$(mktemp -d)"
ENV_FILE="$WORK/stack.env"

# Throwaway secrets, different on every run.
cat > "$ENV_FILE" <<ENV
DOMAIN=localhost
INSTANCE=e2e
PUBLIC_ORIGIN=https://localhost:${HTTPS_PORT}
MYSQL_ROOT_PASSWORD=$(openssl rand -hex 12)
MYSQL_PASSWORD=$(openssl rand -hex 12)
JWT_SECRET=$(openssl rand -hex 48)
SECRETS_KEY=$(openssl rand -base64 32)
OPERATOR_NAME=Example Ltd, Prague
CONTACT_EMAIL=privacy@example.test
REQUIRE_TERMS_ACCEPTANCE=true
MOCK_IDP_DIR=$HERE/mock-idp
MOCK_IDP_CERTS=$WORK/idp
MOCK_IDP_PORT=${MOCK_IDP_PORT:-9443}
ENV

# The mock OpenID Connect provider needs https: a throwaway CA (trusted by the backend through
# NODE_EXTRA_CA_CERTS) and a certificate for both names it is reached by.
IDP_CERTS="$WORK/idp"; mkdir -p "$IDP_CERTS"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=NOAgenda e2e CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign" \
  -keyout "$IDP_CERTS/ca.key" -out "$IDP_CERTS/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=mock-idp" -keyout "$IDP_CERTS/idp.key" -out "$IDP_CERTS/idp.csr" 2>/dev/null
printf 'subjectAltName=DNS:mock-idp,DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n' > "$IDP_CERTS/ext.cnf"
openssl x509 -req -in "$IDP_CERTS/idp.csr" -CA "$IDP_CERTS/ca.pem" -CAkey "$IDP_CERTS/ca.key" -CAcreateserial \
  -days 2 -extfile "$IDP_CERTS/ext.cnf" -out "$IDP_CERTS/idp.pem" 2>/dev/null
rm -f "$IDP_CERTS/ca.key" "$IDP_CERTS/idp.csr"
chmod 755 "$IDP_CERTS"; chmod 644 "$IDP_CERTS"/*   # read by the (non-root) containers; throwaway anyway

# The shared reverse proxy (own project) in front of the stack, with a throwaway site file.
SITES="$WORK/sites"; mkdir -p "$SITES"; chmod 755 "$SITES"   # the container runs without DAC_OVERRIDE
printf 'localhost {\n\timport noagenda e2e\n}\n' > "$SITES/e2e.caddy"
chmod 644 "$SITES/e2e.caddy"
EDGE_ENV="$WORK/edge.env"
printf 'HTTP_PORT=%s\nHTTPS_PORT=%s\nSITES_DIR=%s\n' "${HTTP_PORT:-8088}" "$HTTPS_PORT" "$SITES" > "$EDGE_ENV"
EDGE=(docker compose -p noagenda-e2e-edge -f "$ROOT/docker/docker-compose.edge.yml" --env-file "$EDGE_ENV")

DC=(docker compose -p "$PROJECT" -f "$ROOT/docker/docker-compose.prod.yml" -f "$ROOT/docker/docker-compose.build.yml" -f "$HERE/docker-compose.e2e.yml" --env-file "$ENV_FILE")

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "--- container logs (last 80 lines each) ---"
    mkdir -p "$HERE/artifacts"
    { "${DC[@]}" logs --no-color; "${EDGE[@]}" logs --no-color; } > "$HERE/artifacts/stack.log" 2>&1 || true
    "${DC[@]}" logs --no-color --tail 80 backend frontend mock-idp 2>&1 || true
    "${EDGE[@]}" logs --no-color --tail 80 caddy 2>&1 || true
  fi
  if [ "${KEEP:-}" = "1" ]; then
    echo "Stack left running at https://localhost:${HTTPS_PORT} (project $PROJECT). Remove with:"
    echo "  docker compose -p $PROJECT -f docker/docker-compose.prod.yml -f docker/docker-compose.build.yml -f e2e/docker-compose.e2e.yml --env-file $ENV_FILE down -v --rmi local"
    echo "  docker compose -p noagenda-e2e-edge -f docker/docker-compose.edge.yml --env-file $EDGE_ENV down -v"
  else
    "${DC[@]}" down -v --rmi local >/dev/null 2>&1 || true
    "${EDGE[@]}" down -v >/dev/null 2>&1 || true
    rm -rf "$WORK"
  fi
  exit "$status"
}
trap cleanup EXIT

echo "== starting the shared proxy and building the production stack"
"${EDGE[@]}" up -d
"${DC[@]}" up -d --build

echo "== waiting for the stack"
for i in $(seq 1 90); do
  if curl -fsk "https://localhost:${HTTPS_PORT}/api/health" 2>/dev/null | grep -q '"ok"' \
     && curl -fsk -o /dev/null "https://localhost:${HTTPS_PORT}/user/login" 2>/dev/null; then
    break
  fi
  [ "$i" -eq 90 ] && { echo "stack did not become healthy" >&2; exit 1; }
  sleep 2
done
for i in $(seq 1 30); do
  curl -fs --cacert "$IDP_CERTS/ca.pem" -o /dev/null "https://localhost:${MOCK_IDP_PORT:-9443}/.well-known/openid-configuration" && break
  [ "$i" -eq 30 ] && { echo "mock IdP did not start" >&2; exit 1; }
  sleep 1
done

echo "== installing the browser test dependencies"
cd "$HERE"
npm ci --no-audit --no-fund
if [ "${CI:-}" = "true" ]; then npx playwright install --with-deps chromium; else npx playwright install chromium; fi

echo "== running the browser test"
# The throwaway stack uses Caddy's self-signed certificate; the browser is told to accept it, and so must node's fetch.
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
MOCK_IDP_ISSUER="https://mock-idp:9443" \
BACKEND_EXEC="${DC[*]} exec -T backend" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node ui.mjs

echo "== running the browser state test"
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node state.mjs

echo "== running the everyday views test"
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node views.mjs

echo "== running the working together test"
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
BACKEND_EXEC="${DC[*]} exec -T backend" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node collab.mjs

echo "== running the everyday pages test"
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
BACKEND_EXEC="${DC[*]} exec -T backend" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node pages.mjs

echo "== running the dialogs test"
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node dialogs.mjs

echo "== running the documents test"
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node documents.mjs

# The API answers 300 requests a minute per route and address, and all these scripts share one address.
sleep 60

echo "== running the first hour test"
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
BACKEND_EXEC="${DC[*]} exec -T backend" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node first-hour.mjs

echo "== running the accessibility test"
NODE_TLS_REJECT_UNAUTHORIZED=0 \
BASE_URL="https://localhost:${HTTPS_PORT}" \
MAILPIT_URL="http://127.0.0.1:8126" \
ARTIFACTS_DIR="$HERE/artifacts" \
  node a11y.mjs
