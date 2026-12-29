# S4-PR1 — Accept webhook events

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 1
- Ticket type: Story

## Overview

Accept a bounded JSON value through the hub's existing HTTP listener and normalize it into the event and source models.

## Implementation Steps

1. [ ] Test valid and rejected requests, cache-before-dispatch order, and isolation from `/mcp` and `/ws`.
2. [ ] Add host config for at most 16 named hooks. IDs are lowercase alphanumeric with optional hyphens, 1–40 characters. Each hook declares a fixed event type, category and environment variable name for its bearer. Validate configuration at startup, including distinct secrets.
3. [ ] Add exact `POST /webhooks/<id>` through Caddy HTTPS. Accept only `application/json` with a closed `{value: finite number}` object, up to 1 KiB. Authenticate with the hook's own bearer, using existing secret handling conventions. Reuse bounded HTTP reading and limit each hook to a burst of 10 plus one request per second of refill.
4. [ ] Normalize a valid request to `{id, type, category, receivedAt, origin, value}`. Use hub-assigned UUID and timestamp. Store the latest value in memory before invoking the in-process event handler. Reply 202 after admission to the bounded hub queue. Until PR8 there is no live rule subscriber.

## Acceptance Tests Covered

- AT-EVT01

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

Use 401 for unavailable credentials or hooks, 405 for method, 415 for media, 413 for body size, 400 for malformed data and 429 for throttling or a full queue. Rejection changes neither source nor event state. Log safe route IDs and outcomes. Keep credentials and payloads out of logs. Each admitted retry is a new event.
