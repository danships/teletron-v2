# S2-PR9 — Verify the scheduled wall display

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 9
- Ticket type: Story
- Depends on: [S2-PR3](003-persist-schedule-config.md), [S2-PR5](005-activate-scheduled-scenes.md), [S2-PR8](008-module-done-duration.md)

## Overview

Demonstrate the completed scheduling slice through the shipped pairing, storage, transport and kiosk paths.

---

## Implementation Steps

1. [ ] Write a MySQL-backed wall fixture alongside `integration/first-display.test.ts`. Use the real hub and node, fake controllable time, injected HTTP provider fixtures and DOM assertions from loopback SSE.
2. [ ] Stage two visibly distinct example scenes and a clock fallback. Exercise weekday/time switching, skipped entries, all three duration modes, loss of a visible source subscriber and a fallback gap.
3. [ ] Stop the hub and restart the node against its cache. Assert the clock and offline indicator. Restart the hub, assert the current window and scene replay before ready clears the indicator, and verify monotonic revisions.
4. [ ] Exercise the schedule apply, enable and disable CLI commands from the prerequisite plans. Verify that enabling starts the schedule and disabling restores the selected static scene. Document the sequence and Pi/Caddy smoke in `docs/operations/first-display.md`. Wire the integration test into MySQL CI if needed and record physical wall evidence separately.

## Acceptance Tests Covered

- **AT-SCH11:** Given a paired wall display and a saved schedule, distinct
  scheduled scenes and fallback reach the renderer across a window change,
  outage and reconnect. Cached display, local clock, lazy fetch and offline
  indicator behavior remain observable end to end.

## Verification

Run the targeted MySQL acceptance suite, full `pnpm check`, and the documented physical wall smoke with Dan's test setup.

## Edge Cases & Error Handling

Retain evidence for outage, reconnect and fallback. If hardware or credentials are unavailable, record exactly which checks are pending before physical sign-off.

## Security Considerations

Use fixtures or non-production provider settings. Record observed states without credentials, full request URLs or tokens.
