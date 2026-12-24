#!/usr/bin/env bash
# Runs only on the disposable CI runner after the production updater tests.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${COMPOSE_PROJECT_NAME:-} == pcbcraft-ci ]]
docker compose -p pcbcraft-fresh -f compose.production.yaml stop app db
export COMPOSE_PROJECT_NAME=pcbcraft-portainer
unset PCBCRAFT_IMAGE PCBCRAFT_LOG_SETUP_CODE
stack() { docker compose -f portainer-stack.yml "$@"; }
stack config --quiet
jq -e '.version == "3" and .templates[0].type == 3 and
  .templates[0].repository.stackfile == "portainer-stack.yml" and
  .templates[0].logo == "https://raw.githubusercontent.com/BerretW/PCBCraft/main/public/pcbcraft.svg"' portainer.json
test -s public/pcbcraft.svg
# test-update.sh tags the locally built image as dev, never fetch a prior release here.
stack up -d --wait --wait-timeout 180 --no-build --pull never
log_count() {
  stack logs --no-color app | awk '/PCBCraft setup code:/ {n++} END {print n+0}'
}
test "$(log_count)" = 0
export PCBCRAFT_LOG_SETUP_CODE=true
stack up -d --wait --wait-timeout 180 --no-deps --pull never app
test "$(log_count)" = 1
stack exec -T app node --input-type=module - setup < scripts/ci-postgres-smoke.mjs
stack restart app
stack up -d --wait --wait-timeout 180 --no-deps --pull never app
test "$(log_count)" = 1
stack exec -T app node --input-type=module - recover < scripts/ci-postgres-smoke.mjs
