#!/usr/bin/env bash
# Bootstrap a new Compose project only. Never remove an existing installation.
set -euo pipefail
cd -- "$(dirname -- "$0")"
exec 9<.
flock -n 9 || { echo 'Instalace nebo aktualizace již běží.' >&2; exit 1; }
tag=${1:-dev}
if (( $# > 1 )) || [[ ! $tag =~ ^(dev|latest|v?[0-9]+\.[0-9]+\.[0-9]+|sha-[0-9a-f]{12,40})$ ]]; then
  echo 'Použití: ./install.sh [dev|latest|X.Y.Z|sha-…]' >&2
  exit 2
fi
export PCBCRAFT_IMAGE="ghcr.io/berretw/pcbcraft:$tag"
compose() { docker compose -f compose.production.yaml "$@"; }
volume=$(compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["volumes"]["postgres_data"]["name"])')
containers=$(compose ps -aq)
volumes=$(docker volume ls -q)
if [[ -n $containers ]] || grep -Fxq "$volume" <<< "$volumes"; then
  echo 'Projekt už má kontejnery nebo databázi. Použijte nový adresář s jiným názvem projektu.' >&2
  exit 1
fi
compose pull app
compose up -d --no-build --wait --wait-timeout 180
curl -fsS --max-time 10 http://127.0.0.1:3004/api/health >/dev/null
echo 'Otevřete cílovou HTTPS adresu nebo na tomto počítači http://localhost:3004.'
echo 'Soukromý instalační kód pro první spuštění (nesdílejte):'
compose exec -T app cat /tmp/pcbcraft-setup-code
