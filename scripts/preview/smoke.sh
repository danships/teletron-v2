#!/usr/bin/env bash
set -euo pipefail
shopt -s inherit_errexit

image="${1:-teletron-preview:smoke}"
name="teletron-preview-smoke-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT

check_fresh_container() {
  docker run -d --name "$name" -p 127.0.0.1::8081 \
    -e DATABASE_URL=/tmp/teletron-preview.sqlite3 "$image" >/dev/null
  for ((attempt = 0; attempt < 60; attempt++)); do
    status=$(docker inspect --format '{{.State.Status}}/{{.State.Health.Status}}' "$name")
    [[ $status == running/healthy ]] && break
    [[ $status == running/starting ]] || break
    sleep 1
  done
  if [[ $status != running/healthy ]]; then
    docker logs "$name" >&2
    docker inspect --format '{{json .State.Health}}' "$name" >&2
    return 1
  fi
  test -n "$(docker port "$name" 8081)"
  test "$(docker inspect --format '{{json .Mounts}}' "$name")" = '[]'
  docker exec "$name" node --disable-warning=ExperimentalWarning --input-type=module -e '
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.env.DATABASE_URL, { readOnly: true });
    for (const table of ["nodes", "scenes"]) {
      if (db.prepare("SELECT count(*) AS total FROM " + table).get().total !== 1) process.exit(1);
    }
  '
  node scripts/preview/check.mjs "http://$(docker port "$name" 8081)"
  docker rm -f "$name" >/dev/null
}

first=$(check_fresh_container)
second=$(check_fresh_container)
[[ -n $first && -n $second && $first != "$second" ]]
