#!/usr/bin/env bash
set -euo pipefail

export PREVIEW_IMAGE="${1:-teletron-preview:smoke}"
export PREVIEW_DB_PASSWORD
PREVIEW_DB_PASSWORD="$(openssl rand -hex 24)"
compose=(docker compose -f scripts/preview/compose.yaml -p "teletron-preview-smoke-$$")
trap '"${compose[@]}" down -v' EXIT
"${compose[@]}" up -d --wait --wait-timeout 180
port="$("${compose[@]}" port app 8081)"
node scripts/preview/check.mjs "http://$port"
