#!/usr/bin/env bash
# Run in the same Compose project as the existing installation.
set -Eeuo pipefail
cd -- "$(dirname -- "$0")"
exec 9<.
flock -n 9 || { echo 'Jiná aktualizace již běží.' >&2; exit 1; }
compose() { docker compose -f compose.production.yaml "$@"; }
repo=ghcr.io/berretw/pcbcraft
unset PCBCRAFT_IMAGE
if (( $# > 1 )); then echo 'Použití: ./update.sh [dev|latest|X.Y.Z|sha-…|rollback]' >&2; exit 2; fi
mode=${1:-update}
if [[ $mode != rollback && $mode != update ]]; then export PCBCRAFT_TAG="$mode"; fi
compose config --quiet
project=$(compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])')
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || exit 2
previous="pcbcraft-local:previous-$project"
current=$(compose ps -aq app)
old=
if [[ -n $current ]]; then
  old=$(docker inspect --format '{{.Image}}' "$current")
fi
if [[ $mode == rollback ]]; then
  docker image inspect "$previous" >/dev/null || { echo 'Chybí předchozí lokální image.' >&2; exit 1; }
  export PCBCRAFT_IMAGE="$previous"
else
  target=$(compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["app"]["image"])')
  [[ $target == "$repo:"* && ${target#*:} =~ ^(dev|latest|v?[0-9]+\.[0-9]+\.[0-9]+|sha-[0-9a-f]{12,40})$ ]] || {
    echo 'Neplatný image nebo tag PCBCraftu.' >&2; exit 2;
  }
  echo "Stahuji $target"
  compose pull app
  new=$(docker image inspect --format '{{.Id}}' "$target")
  if [[ -n $old && $old != "$new" ]]; then docker tag "$old" "$previous"; fi
fi
start_app() {
  compose up -d --no-build --pull never --wait --wait-timeout 180 --no-deps app &&
    curl -fsS --max-time 10 --retry 3 --retry-connrefused http://127.0.0.1:3004/api/health >/dev/null
}
# Bootstrap only when needed. Never pull a new database during an app update.
if [[ -z $(compose ps -q db) ]]; then
  compose up -d --no-build --wait --wait-timeout 180 db
fi
if start_app; then
  echo "PCBCraft je dostupný. Image: $(docker inspect --format '{{.Image}}' "$(compose ps -q app)")"
  exit 0
fi
echo 'Kontrola selhala. Databáze se automaticky nevrací.' >&2
if [[ -n $old && $mode != rollback && $old != "$new" ]]; then
  export PCBCRAFT_IMAGE="$previous"
  if start_app; then
    echo 'Předchozí image je znovu v provozu.' >&2
  else
    echo 'Selhal i návrat. Prověřte logy a kompatibilitu databáze.' >&2
  fi
fi
exit 1
