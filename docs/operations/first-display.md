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

Start the hub and leave it running:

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

- If the hub fails to start, check MySQL access and the control socket directory's
  owner and permissions. An assigned wall scene requires both provider settings.
- If the node stays offline, check the Caddy certificate and `/ws` route, then
  check the node ID, name, token and `hdmi` grant.
- If subscribers are unavailable, check that the configured channel exposes its
  count and that the API key has access and quota. The source retries on its
  normal refresh interval and keeps the last successful value.
- If the wall is empty while offline, check that the node previously connected
  and that it can read and write the same persistent state directory.
