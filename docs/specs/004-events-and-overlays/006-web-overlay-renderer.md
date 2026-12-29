# S4-PR6 — Render and expire overlays on the Pi

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 6
- Ticket type: Story

## Overview

Render one web overlay over the existing base scene. Negotiate 1.3 once the node understands the snapshot contract.

## Implementation Steps

1. [ ] Test active display and generation checks, duplicate/reordered snapshots, explicit clear, expiry while offline and scene/data changes underneath.
2. [ ] Accept snapshots only from the current socket for the granted address. Keep the highest overlay revision in the current hub generation, including after local expiry. An equal snapshot never extends its deadline. Ignore callbacks for replaced overlays or sockets.
3. [ ] Render bounded text through the existing web text path. Keep the base render loop and its completion signals running. Cache the base scene alone. Use a monotonic timer capped by `remainingMs` and the remaining time until `until`, using the hub clock estimate from the welcome handshake. Drop a snapshot already past that estimate.
4. [ ] Advertise support once the node handler is ready. Test downgrade against a 1.2 hub, reconnect within the same generation and a fresh generation with a lower revision.

## Acceptance Tests Covered

- AT-EVT05 (node rendering, local expiry, scene isolation and snapshot ordering)

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

Keep text escaped through DOM rendering. No HTML, URL, source binding or new component types enter the overlay payload.
