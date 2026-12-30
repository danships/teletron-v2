# Run the first wall display

Use Node.js 24 and the repository's pinned pnpm on the Linux hub and Raspberry Pi.
From the repository root on each machine, install and build:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
```

## Hub and MySQL

Create a dedicated MySQL database and user. Give the user permission to read and
write its data and create or update its tables. The hub initializes the node and
scene tables through SuperSave on startup.

Protect the root `.env` file with mode `0600`. Set these variables on the hub:

| Variable                                | Value                                                                |
| --------------------------------------- | -------------------------------------------------------------------- |
| `DATABASE_URL`                          | `mysql://<user>:<url-encoded-password>@<mysql-host>:3306/<database>` |
| `HUB_PORT`                              | `8080`                                                               |
| `HUB_MCP_ENABLED`                       | `true` when serving MCP through Caddy, defaults to `false`           |
| `HUB_MCP_HOST`                          | Exact HTTPS request Host, for example `hub.example.com`              |
| `WEATHER_LATITUDE`, `WEATHER_LONGITUDE` | Wall location in decimal degrees                                     |
| `YOUTUBE_API_KEY`                       | API key from a project with YouTube Data API v3 enabled              |
| `YOUTUBE_CHANNEL_ID`                    | ID of the channel with a public subscriber count                     |

Webhook ingress is opt-in. Set `HUB_WEBHOOKS` to a JSON array such as
`[{"id":"door","type":"door.open","category":"home","secretEnv":"DOOR_WEBHOOK_TOKEN"}]`
and set the named environment variable to a long random, distinct bearer (for example, generate one with `openssl rand -hex 32`) containing only letters,
digits, underscores or hyphens. Configure no more than 16 hooks. Missing credentials
leave the hook unavailable. Send `POST /webhooks/door` with that bearer, the `Content-Type: application/json` header, and a JSON
body such as `{"value":1}`. Keep the environment file and bearer private; do not log
request bodies or authorization headers at Caddy. Each accepted POST is a new event.

Keep the YouTube key on the hub. The wall labels the count as rounded because
the provider rounds it down to three significant figures.
[YouTube channel statistics](https://developers.google.com/youtube/data/reference/rest/v3/channels#statistics.subscriberCount)

On the production VPS, install the shared lock and configure the service to
start the hub through `scripts/vps/hub` as described in the
[agent credentials runbook](agent-credentials.md). Start the configured service
and leave it running.

For isolated development or testing with a separate database, start the hub
directly:

```sh
pnpm --filter @teletron/hub start
```

## Pair and author through MCP

Use the [local agent maintenance command](agent-credentials.md) during a hub
maintenance window to issue a bearer. Configure the client for
`https://hub.example.com/mcp` and supply the bearer from its secret store on every
request. See the [transport runbook](mcp-transport.md) for client and TLS setup.

| Operation              | Tool and inputs                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| Pair the Pi            | `v1_node_create` with `{"name":"wall-pi","grants":[{"type":"display:web","instance":"hdmi","scope":"local"}]}` |
| Issue a replacement    | `v1_node_issue_token` with `nodeId` and `grants`. Inspect existing grants and token IDs with `v1_nodes_list`.  |
| Revoke a node token    | `v1_node_revoke` with `nodeId` and `tokenId`                                                                   |
| Assign a static scene  | `v1_scene_apply` with `name`, `nodeId`, `instance`, `scene` and `expectedRevision`                             |
| Save a scene for later | `v1_scene_stage` with `name`, `nodeId`, `instance` and `scene`                                                 |
| Save a candidate       | `v1_schedule_apply` with `json`, `expectedCandidateVersionId`, and `requestId`                                 |
| Activate a candidate   | `v1_schedule_enable` with `address` and candidate `versionId`                                                  |
| Return to static       | `v1_schedule_disable` with `address`, `expectedActiveVersionId`, `sceneId`, and `versionId`                    |

Save the one-time pairing token directly to the Pi's owner-only `.env` with its
node ID and name. Pass the parsed object from
`examples/scenes/first-display.json` as `scene`, with instance `hdmi`. Read
`v1_display_status` for `wall-pi/hdmi` and use the observed revision (zero before
the first assignment). Save the returned static `sceneId` and `versionId` for
recovery. Stage the fallback and playlist scenes and use their returned references
in the schedule below.
This example schedules the `daytime` playlist on weekdays from 08:00 to 18:00
in Amsterdam and uses the fallback outside that window.

```json
{
  "address": "wall-pi/hdmi",
  "timeZone": "Europe/Amsterdam",
  "fallback": {
    "sceneId": "staged-fallback-scene-id",
    "versionId": "2b6b2626-ec40-48c7-8fd4-1cb7cbdd078a"
  },
  "playlists": [
    {
      "name": "daytime",
      "entries": [
        {
          "scene": {
            "sceneId": "staged-playlist-scene-id",
            "versionId": "b465e6a1-f3ed-4db2-8e74-a584684a7d95"
          },
          "duration": { "kind": "fixed", "durationMs": 30000, "minMs": 30000, "maxMs": 30000 }
        }
      ]
    }
  ],
  "windows": [
    {
      "name": "weekday-daytime",
      "weekdays": ["mon", "tue", "wed", "thu", "fri"],
      "start": "08:00",
      "end": "18:00",
      "playlist": "daytime"
    }
  ]
}
```

Send the serialized schedule as the `json` string. Read
`v1_display_status` for the current candidate ID, or use `null` when absent.
Generate a UUID for `requestId` and retain the original arguments for retry.
Saving preserves the current assignment. Enable the returned candidate version
for `wall-pi/hdmi` when ready to switch the wall.

## Caddy and Raspberry Pi

Point the hub hostname's DNS at the server and let Caddy terminate TLS. With
Caddy on the same host as the hub, the site can use this route:

```caddyfile
hub.example.com {
    @hub path /ws /mcp /webhooks/*
    handle @hub {
        reverse_proxy 127.0.0.1:8080
    }
    handle {
        respond 404
    }
}
```

Allow public HTTPS through Caddy and keep the hub port private. The public
upstream allowlist includes `/ws`, `/mcp`, and `/webhooks/*`; the hub validates each webhook path. Keep local maintenance
and test or preview services outside that upstream.

Set the Pi variables in its repository-root `.env`:

| Variable                             | Value                                         |
| ------------------------------------ | --------------------------------------------- |
| `HUB_URL`                            | `wss://hub.example.com` (the node adds `/ws`) |
| `NODE_ID`, `NODE_NAME`, `NODE_TOKEN` | Values from the pairing command               |
| `NODE_INSTANCE`                      | `hdmi`                                        |
| `NODE_STATE_DIR`                     | Absolute writable path on persistent disk     |
| `NODE_RENDERER_PORT`                 | Optional, defaults to `8081`                  |

In one terminal, start the node from the repository root as the Pi display
user. Use the same user and state directory when configuring startup on login
or boot.

```sh
pnpm --filter @teletron/node start
```

Leave the node running. Once the renderer starts, open a separate terminal
in the Pi's graphical session and start Chromium.

```sh
chromium --kiosk http://127.0.0.1:8081/
```

## Check the wall

Confirm the clock advances and the weather and rounded subscriber count appear.
Stop the hub and confirm the offline marker appears while the clock and last
values stay visible. Restart the Pi node while the hub is down, then bring the
hub back and confirm the marker clears after reconnect.

For a schedule using a `done` duration, set `moduleId` to a local module in
the pinned scene and supply positive `minMs` and `maxMs` bounds. The selected
module displays a five-second countdown when the kiosk is online at the
loopback URL above. The hub holds the entry until its minimum and uses the
maximum if the countdown cannot report completion or the node negotiates 1.0.

### Scheduled wall acceptance

The automated MySQL suite uses disposable data, loopback provider fixtures, a
controlled clock, a paired node and DOM assertions from the node's SSE stream.
Run it on Linux with Node.js 24 and a disposable MySQL 8.4 server. Set
`DATABASE_URL` to a test database with permission to create and drop fixture
schemas.

```sh
pnpm build
pnpm exec vitest run --config apps/hub/integration/vitest.config.ts integration/scheduled-wall.test.ts
```

Physical sign-off requires a paired test Pi, an authorized test hub behind Caddy
and non-production provider settings. Record the deployed revision, time zone,
wall states and observations without credentials or full provider request URLs.

1. Connect the Pi over the Caddy `wss://` route and open the loopback Chromium
   kiosk. Confirm TLS, pairing and the clock, weather and rounded subscriber
   count on the HDMI display.
2. Stage two visibly distinct scenes and a clock fallback. Save a schedule
   with near-term windows in the test zone. Confirm saving preserves the static
   scene. Enable it and observe the fixed, expression and completion advances,
   a skipped entry and the clock during a gap. Confirm provider refresh stops
   when its final visible subscriber disappears.
3. Stop the test hub and restart the Pi node using its existing state directory.
   Observe the cached scene and offline marker, and check that the clock ticks.
   Restart the hub after a window change. Observe the current scene before the
   marker clears, and check the delivery revisions increase on scene changes.
4. Disable the schedule and confirm the chosen static scene returns.

Physical Pi/Caddy observations are pending. CI and the public preview provide
automated evidence. The preview serves a static fixture over its public
listener and leaves the loopback completion callback disabled.

- If the hub fails to start, check MySQL access, the service lock and the MCP
  host configuration. An assigned wall scene requires its provider settings.
- If the node stays offline, check the Caddy certificate and `/ws` route, then
  check the node ID, name, token and `hdmi` grant.
- If subscribers are unavailable, check that the configured channel exposes its
  count and that the API key has access and quota. The source retries on its
  normal refresh interval and keeps the last successful value.
- If the wall is empty while offline, check that the node previously connected
  and that it can read and write the same persistent state directory.

## Deploy the cutover build and recover from an MCP outage

Record the release SHA, make an operator-only database backup, and record
the current revision, candidate, active pointer and saved static pin. Build in
a fresh release checkout so old compiled files cannot ship. After stopping the
old hub and confirming it exited, remove the retired socket setting and only
its obsolete socket file in the owned runtime directory if it is still there.
Keep the permanent hub lock. Start the new release through the existing
`scripts/vps/hub` launcher. Verify authenticated MCP and WSS reconnect with the
existing node credentials and wall cache before completing the cutover.

1. Contain MCP by blocking the exact `/mcp` route at Caddy or setting
   `HUB_MCP_ENABLED=false` and restarting the hub. Keep `/ws` active and verify
   the wall reconnects.
2. If the handler needs repair, deploy a verified forward build that reads and
   preserves completion variants and scene and schedule provenance. Record its
   SHA and compatibility evidence. The policy stays forward-only after the first
   saved `done` version, even if those versions later expire.
3. Restore the exact Caddy route and hub flag as needed. Verify authenticated
   `v1_display_status` through Caddy. If MCP remains unavailable, keep containment
   and continue the forward repair.
4. If static recovery is needed, pass the observed active version and the saved
   static pin to `v1_schedule_disable`. Verify the active pointer clears, the wall
   shows the pin through reconnect, and schedule history remains available.

Use the exclusive host command only for agent credentials. Database restore
is incident recovery requiring owner approval because it can discard newer writes.
