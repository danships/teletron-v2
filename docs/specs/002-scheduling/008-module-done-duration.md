# S2-PR8 — Advance bounded playlists on module completion

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 8
- Ticket type: Story
- Depends on: [S2-PR6](006-cached-playlist-expressions.md), [S2-PR7](007-scene-completion-protocol.md)

## Overview

Connect the selected local module's completion signal to the existing hub deadline for a done entry. The hub retains interval and scene authority.

---

## Implementation Steps

1. [ ] Write fake-time and node/session integration tests first. Cover an early done, a valid done, silence until maximum, resync, repeated activation of the same scene and superseded senders.
2. [ ] Add the approved done-duration authoring variant with a module reference, bounds and completion fixture. Use the approved local Pi path to emit at most one signal per active revision while online. Clear pending node callbacks when the scene or connection is replaced.
3. [ ] Accept completion only from the current ready session for the active address, revision and module. Latch an early valid signal until the minimum. Advance at the maximum if no signal arrives. Use the same guarded transition path for both.
4. [ ] Never extend the original hub deadline on replay or resync. Keep the maximum for 1.0 peers and invalidate old completion work when a named schedule preempts the entry.

## Acceptance Tests Covered

- **AT-SCH10:** Given a done entry, the active module advances it no earlier
  than its minimum, its maximum advances it without a signal, and stale,
  duplicate or wrong-target signals cannot advance a different activation.

## Verification

Run the mixed-version, fake-time and renderer/node fixture tests, then `pnpm check`.

## Edge Cases & Error Handling

A duplicate or late signal never advances a new entry. Losing the connection mid-entry leaves the Pi cache visible and the hub ready to reconcile the current window on return.

## Security Considerations

Keep the completion path local and bound to the authenticated session. Browser or scene data cannot choose a different target.
