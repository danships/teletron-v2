#!/usr/bin/env bash
set -euo pipefail
fixture=$(mktemp -d)
holder=
cleanup() {
  if [[ -n "$holder" ]]; then kill "$holder" 2>/dev/null || true; fi
  rm -r -- "$fixture"
}
trap cleanup EXIT
mkdir -p "$fixture/scripts/vps" "$fixture/bin"
install -m 0600 /dev/null "$fixture/hub.lock"
inode=$(stat -c '%i' "$fixture/hub.lock")
cp scripts/vps/{hub,agent-admin,with-hub-lock} "$fixture/scripts/vps/"
# Replace only the installed production path. Exercise the actual launcher commands and flock.
sed -i "s|/var/lib/teletron/lock/hub.lock|$fixture/hub.lock|" "$fixture/scripts/vps/with-hub-lock"
cat > "$fixture/bin/node" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$2" >> "$OPEN_MARKER"
if [[ "${3:-}" != list ]]; then exec sleep 30; fi
EOF
chmod +x "$fixture/bin/node"
export PATH="$fixture/bin:$PATH" OPEN_MARKER="$fixture/opened"
hub="$fixture/scripts/vps/hub"
admin="$fixture/scripts/vps/agent-admin"

compete() {
  local expected=$1 loser=$2 status=0
  shift 2
  for ((attempt=0; attempt<100; attempt++)); do
    if [[ -s "$OPEN_MARKER" ]]; then break; fi
    sleep .05
  done
  [[ $(cat "$OPEN_MARKER") == "$expected" ]]
  bash "$loser" "$@" || status=$?
  [[ $status == 75 && $(cat "$OPEN_MARKER") == "$expected" ]]
  kill "$holder"
  wait "$holder" || true
  holder=
  [[ $(stat -c '%i' "$fixture/hub.lock") == "$inode" ]]
  : > "$OPEN_MARKER"
}

bash "$hub" &
holder=$!
compete apps/hub/dist/index.js "$admin" list
bash "$admin" revoke example &
holder=$!
compete apps/hub/dist/agent-admin.js "$hub"
bash "$admin" list
[[ $(cat "$OPEN_MARKER") == apps/hub/dist/agent-admin.js ]]
