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
export REAL_DOCKER
REAL_DOCKER=$(command -v docker)
cat > "$shim/docker" <<'SH'
#!/bin/bash
if [[ "$*" == "compose -f compose.production.yaml pull app" ]]; then exit 0; fi
exec "$REAL_DOCKER" "$@"
SH
chmod +x "$shim/docker"
export PATH="$shim:$PATH"
./update.sh sha-000000000000
docker tag "$original" pcbcraft-smoke:base
docker build -t "$candidate" - <<'DOCKER'
FROM pcbcraft-smoke:base
HEALTHCHECK --interval=1s --timeout=2s --start-period=1s --retries=1 CMD exit 1
CMD ["sleep", "300"]
DOCKER
if ./update.sh sha-000000000000 > "$shim/report" 2>&1; then
  echo 'Broken image unexpectedly accepted' >&2
  exit 1
fi
cat "$shim/report"
grep -Fq 'Předchozí image je znovu v provozu.' "$shim/report"
test "$(docker inspect -f '{{.Image}}' "$(docker compose ps -q app)")" = "$original"
./update.sh rollback
docker compose exec -T app node --input-type=module - recover < scripts/ci-postgres-smoke.mjs
