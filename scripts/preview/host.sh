#!/usr/bin/env bash
# Install as a trusted host-side forced command. See docs/pr-previews.md.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

command=${SSH_ORIGINAL_COMMAND:-}
if [[ $command =~ ^deploy\ ([1-9][0-9]{0,8})\ ([a-f0-9]{40})$ ]]; then
  pr=${BASH_REMATCH[1]}
  revision=${BASH_REMATCH[2]}
elif [[ $command =~ ^teardown\ ([1-9][0-9]{0,8})$ ]]; then
  pr=${BASH_REMATCH[1]}
else
  echo 'Invalid Teletron preview command' >&2
  exit 2
fi

base="teletron-pr-$pr"
routes=/etc/caddy/teletron-previews
site="$routes/$base.caddy"
export DOCKER_HOST=unix:///run/teletron-preview/docker.sock
unset DOCKER_CONTEXT
[[ -S ${DOCKER_HOST#unix://} ]]
exec 9>/run/lock/teletron-previews.lock
flock -w 240 9

compose() {
  docker compose -f /opt/teletron-preview/compose.yaml -p "$base-$1" "${@:2}"
}

reload_caddy() {
  caddy reload --config /opt/teletron-preview/Caddyfile --adapter caddyfile \
    --address unix//run/teletron-preview-caddy/admin.sock
}

remove_images() {
  local images
  images=$(docker image ls --format '{{.Repository}}:{{.Tag}}' --filter "reference=teletron-preview:pr-$pr-*")
  for tag in $images; do
    [[ $tag == "${1:-}" ]] || docker image rm "$tag"
  done
}

export PREVIEW_IMAGE="teletron-preview:pr-$pr-${revision:-unused}"
export PREVIEW_DB_PASSWORD
PREVIEW_DB_PASSWORD=$(openssl rand -hex 24)

saved=$(mktemp "$routes/.$base.XXXXXX")
trap 'rm -f -- "$saved"' EXIT
if [[ -f $site ]]; then
  cp -- "$site" "$saved"
fi

restore_site() {
  if [[ -s $saved ]]; then
    cp -- "$saved" "$site"
    chmod 644 "$site"
  else
    rm -f -- "$site"
  fi
}

if [[ -z ${revision:-} ]]; then
  rm -f -- "$site"
  if ! reload_caddy; then
    restore_site
    exit 1
  fi
  compose a down -v
  compose b down -v
  remove_images
  exit
fi

# Reconcile a route left on disk by an interrupted deployment before reusing its standby slot.
reload_caddy
active=a
if [[ -s $saved ]]; then
  read -r mark active < "$saved"
  [[ $mark == '#' && $active =~ ^[ab]$ ]]
fi
standby=b
[[ $active == b ]] && standby=a
compose "$standby" down -v
docker image load
docker image inspect "$PREVIEW_IMAGE" >/dev/null
if ! compose "$standby" up -d --pull missing --wait --wait-timeout 180; then
  compose "$standby" down -v
  exit 1
fi

port=$(compose "$standby" port app 8081)
[[ $port =~ ^127\.0\.0\.1:[0-9]+$ ]]
candidate=$(mktemp "$routes/.$base.XXXXXX")
printf '# %s\n@teletron%s host %s.preview.dbgdan.com\nhandle @teletron%s {\n  reverse_proxy %s {\n    header_down X-Teletron-Preview-Revision %s\n  }\n}\n' \
  "$standby" "$pr" "$base" "$pr" "$port" "$revision" > "$candidate"
chmod 644 "$candidate"
mv -- "$candidate" "$site"
if ! reload_caddy; then
  restore_site
  compose "$standby" down -v
  exit 1
fi

compose "$active" down -v
remove_images "$PREVIEW_IMAGE"
