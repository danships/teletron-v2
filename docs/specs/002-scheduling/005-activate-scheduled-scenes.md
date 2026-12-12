# S2-PR5 — Activate scheduled scenes through display sessions

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 5
- Ticket type: Story
- Depends on: [S2-PR3](003-persist-schedule-config.md), [S2-PR4](004-fixed-playlist-selection.md)

## Overview

Connect fixed playlists to live delivery and resume. Introduce explicit schedule enable and disable operations for one granted display address.

---

## Implementation Steps

1. [ ] Write transport tests first for two consecutive scenes, receive-size rejection, disconnect/reconnect, stale timers and save-before-send recovery.
2. [ ] Wire schedule enable/disable and selection to the existing hub queue. Revalidate references and grants before promoting a saved candidate or restoring a static scene. Save the effective scene/version and new monotonic revision in the existing assignment slot before publishing through the scene repository. Update activation mode, active config version and assignment in one node write.
3. [ ] Start or reconcile from the current window before initial session replay. Keep a single active timer for the ready current session and invalidate old callbacks on replacement, revoke, disconnect or config change.
4. [ ] Reuse `scene-frames.ts` for scene/snapshot ordering, the visible-scene source subscription path and `display.resync`. Reconcile an uncertain saved write by reading current state or closing for replay. Preserve direct apply for unscheduled targets.

## Acceptance Tests Covered

- **AT-SCH07:** Given a live or returning display, scheduling delivers the
  effective scene at a monotonic revision with the matching snapshots; restart
  and failed delivery reconcile through the existing replay path.

## Verification

Run session delivery/recovery and source-session tests, then `pnpm check`.

## Edge Cases & Error Handling

A newly reported smaller limit follows the existing recovery behavior. A timer from a superseded session cannot write. Test no accumulating scene versions during rotation.

## Security Considerations

Verify the exact granted address on each activation and keep the existing frame and local-control boundaries.
