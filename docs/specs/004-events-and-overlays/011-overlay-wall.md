# S4-PR11 — Verify the webhook-to-wall slice

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 11
- Ticket type: Story

## Overview

Use the existing test-hub MySQL/Caddy/Pi acceptance paths to prove the visible outcome and capture evidence.

## Implementation Steps

1. [ ] Add a wall fixture that authors a webhook-bound scheduled scene with MCP, sets display policies and applies two rules targeting the same Pi. Add a second display with the alert category excluded.
2. [ ] Publish a routine notification and a higher-priority doorbell alert. Assert ordering, remaining time, current scheduled scene on clear, updated webhook data and no alert on the second display. Repeat with socket loss and hub restart. Cover the existing Slice 3 scheduling and offline paths in regression checks.
3. [ ] Write the operator procedure with test-only webhook setup, MCP preview, the two POSTs, recovery and cleanup. Run the fixture and `pnpm check`. Record test-hub results and physical Pi/Caddy sign-off as distinct evidence.

## Acceptance Tests Covered

- AT-EVT08

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

Use non-production nodes and credentials. Remove test hooks and policies after rehearsal. Update the roadmap when the slice starts and again once its acceptance condition is met.
