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

Create an owner-only directory for the control socket and protect the root
`.env` file with mode `0600`. Set these variables on the hub:

| Variable                                | Value                                                                |
| --------------------------------------- | -------------------------------------------------------------------- |
| `DATABASE_URL`                          | `mysql://<user>:<url-encoded-password>@<mysql-host>:3306/<database>` |
| `HUB_PORT`                              | `8080`                                                               |
| `HUB_CONTROL_SOCKET`                    | Absolute socket path inside the owner-only directory                 |
| `WEATHER_LATITUDE`, `WEATHER_LONGITUDE` | Wall location in decimal degrees                                     |
| `YOUTUBE_API_KEY`                       | API key from a project with YouTube Data API v3 enabled              |
| `YOUTUBE_CHANNEL_ID`                    | ID of the channel with a public subscriber count                     |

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

On the hub, run these commands as the hub user. Copy the printed node ID, name
and one-time token to the Pi's owner-only `.env` file. Replace `<node-id>` with
the printed ID.

```sh
pnpm --filter @teletron/hub node-cli create wall-pi '[{"type":"display:web","instance":"hdmi","scope":"local"}]'
pnpm --filter @teletron/hub scene-cli wall '<node-id>' hdmi ../../examples/scenes/first-display.json
```

The scene path is relative to the hub package because pnpm runs the script
there. The CLI uses the live local control socket.

To save a scene version for schedule authoring while keeping the display's
current assignment, add `--stage`. The command returns `sceneId` and
`versionId` for the staged version.

```sh
pnpm --filter @teletron/hub scene-cli --stage wall-candidate '<node-id>' hdmi ../../examples/scenes/first-display.json
```

Save a pending schedule as the hub user after staging its fallback and playlist
scenes. Save the example below as `schedule.json` and replace both pairs of
`sceneId` and `versionId` with the values printed by the staging command.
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

```sh
pnpm --filter @teletron/hub schedule-cli /absolute/path/to/schedule.json
```

The command prints the address and saved version ID. The display continues
showing its assigned scene.

Enable the saved schedule for the paired display to start the current window or
show its fallback. To return to static operation, disable it using the scene ID
and version ID printed when you saved the intended static scene.

```sh
pnpm --filter @teletron/hub schedule-cli enable wall-pi/hdmi
pnpm --filter @teletron/hub schedule-cli disable wall-pi/hdmi '<static-scene-id>' '<static-version-id>'
```

Saving the first schedule that uses a `done` duration makes the hub deployment
forward-only. Older hub builds cannot read the persisted duration variant.
Disabling the schedule restores the static wall but keeps the saved schedule,
so it cannot make a binary downgrade safe. Recover with a compatible hub build
and use the disable command if the wall needs to go back to a static scene.
Keep that forward-only recovery policy even if normal retention later expires
every completion version. For MCP recovery after a schedule rollback, use a
build that also preserves the saved rollback provenance.

## Caddy and Raspberry Pi

Point the hub hostname's DNS at the server and let Caddy terminate TLS. With
Caddy on the same host as the hub, the site can use this route:

```caddyfile
hub.example.com {
    reverse_proxy /ws 127.0.0.1:8080
}
```

Allow public HTTPS through Caddy and keep the hub's port private. The control
socket is local to the hub user.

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

- If the hub fails to start, check MySQL access and the control socket directory's
  owner and permissions. An assigned wall scene requires both provider settings.
- If the node stays offline, check the Caddy certificate and `/ws` route, then
  check the node ID, name, token and `hdmi` grant.
- If subscribers are unavailable, check that the configured channel exposes its
  count and that the API key has access and quota. The source retries on its
  normal refresh interval and keeps the last successful value.
- If the wall is empty while offline, check that the node previously connected
  and that it can read and write the same persistent state directory.
