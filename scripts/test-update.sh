#!/usr/bin/env bash
# CI only. Substitute a local, freshly built image for the registry download.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${COMPOSE_PROJECT_NAME:-} == pcbcraft-ci ]]
bash -n update.sh
docker compose -f compose.production.yaml config --quiet
original=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q app)")
candidate=ghcr.io/berretw/pcbcraft:sha-000000000000
docker tag "$original" "$candidate"
shim=$(mktemp -d)
# Same health probe as production, shorter retry budget for the deliberate failure.
cp update.sh "$shim/"
sed -e 's/interval: 10s/interval: 2s/' -e 's/retries: 12/retries: 3/' \
    -e 's/start_period: 30s/start_period: 5s/' compose.production.yaml > "$shim/compose.production.yaml"
export REAL_DOCKER
REAL_DOCKER=$(command -v docker)
cat > "$shim/docker" <<'SH'
#!/bin/bash
if [[ "$*" == "compose -f compose.production.yaml pull app" ]]; then exit 0; fi
exec "$REAL_DOCKER" "$@"
SH
chmod +x "$shim/docker"
export PATH="$shim:$PATH"
docker compose stop app db
./update.sh sha-000000000000
docker tag "$original" pcbcraft-smoke:base
docker build -t "$candidate" - <<'DOCKER'
FROM pcbcraft-smoke:base
CMD ["sleep", "300"]
DOCKER
if "$shim/update.sh" sha-000000000000 > "$shim/report" 2>&1; then
  echo 'Broken image unexpectedly accepted' >&2
  exit 1
fi
cat "$shim/report"
grep -Fq 'Předchozí image je znovu v provozu.' "$shim/report"
test "$(docker inspect -f '{{.Image}}' "$(docker compose ps -q app)")" = "$original"
./update.sh rollback
docker compose exec -T app node --input-type=module - recover < scripts/ci-postgres-smoke.mjs

# Start a different project with clean volumes and no .env. Keep the code out of logs.
docker compose stop app db
docker tag "$original" ghcr.io/berretw/pcbcraft:dev
export COMPOSE_PROJECT_NAME=pcbcraft-fresh
./install.sh dev > "$shim/bootstrap"
[[ $(tail -1 "$shim/bootstrap") =~ ^[0-9a-f]{32}$ ]]
if ./install.sh dev > /dev/null 2>&1; then
  echo 'Installer unexpectedly accepted an existing project' >&2
  exit 1
fi
docker compose -f compose.production.yaml exec -T app node --input-type=module - setup < scripts/ci-postgres-smoke.mjs
