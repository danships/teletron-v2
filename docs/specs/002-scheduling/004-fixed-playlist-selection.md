# S2-PR4 — Select fixed playlist entries and deadlines

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 4
- Ticket type: Story
- Depends on: [S2-PR1](001-scheduling-config.md)

## Overview

Implement the hub's fixed-duration playlist decisions behind clock-driven tests. This is the selection logic that the live scheduling task will call.

---

## Implementation Steps

1. [ ] Write fake-clock tests for cycling, gaps, skipping an ineligible candidate, time-window preemption and bounded fallback retry.
2. [ ] Add selector and deadline logic in `apps/hub/src/scheduling/`. Return the scene reference and next cursor/deadline. Track elapsed duration separately from local weekday/window matching.
3. [ ] Reset the cursor at a changed window, scan at most one playlist pass and return the fallback during gaps or when no eligible entry remains. In an active window, schedule the next decision at the earlier of the entry or fallback deadline and the next window boundary.
4. [ ] Provide the selector with a supplied clock and eligibility result. Reuse the selection path for the later expression and completion modes.

## Acceptance Tests Covered

- **AT-SCH06:** Given an active window, a fake clock advances a fixed
  playlist in order, switches at the next boundary and selects the fallback
  during gaps or when every entry is skipped.

## Verification

Run fake-clock selector tests, then `pnpm check`.

## Edge Cases & Error Handling

Handle equal timestamps, a singleton playlist and a delayed timer across multiple windows. Recompute from current time and avoid catch-up bursts.

## Security Considerations

Validate duration and window inputs before selection. Bound the work to one scan per decision.
