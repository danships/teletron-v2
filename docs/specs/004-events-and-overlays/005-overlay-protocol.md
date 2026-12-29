# S4-PR5 — Negotiate overlay snapshots

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 5
- Ticket type: Story

## Overview

Add the shared schema for a single authoritative overlay snapshot per address.

## Implementation Steps

1. [ ] Test encode/decode, bounds and negotiated limits in the protocol and session fixtures.
2. [ ] Define hub-to-node `display.overlay.set` as `{address, revision, overlay}`. Use a positive safe integer revision ordered per address within the welcome generation. `overlay` is null for clear or `{id, text, until, remainingMs}` with UUID, bounded text, UTC epoch milliseconds and 1–120,000 ms remaining. `until` is the earlier of current display deadline and absolute expiry.
3. [ ] Define support at minor 1.3. Keep the existing advertised minor in this PR. Overlay snapshots are independent of base scene revisions and data generations. No new acknowledgement is required.

## Acceptance Tests Covered

- AT-EVT05 (wire schema and bounds), AT-EVT06 (mixed-version negotiation and receive limits)

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

This touches `packages/protocol/`. Keep payloads compatible with existing envelope bounds. Check address and negotiated receive limit before enqueueing delivery.
