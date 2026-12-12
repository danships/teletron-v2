# ADR-065: Reuse the schedule calendar for playlist selection

- Status: Proposed
- Date: 2026-12-12
- Deciders: Dan

## Context

[S2-PR4](../specs/002-scheduling/004-fixed-playlist-selection.md) selects a scene
and reports when the hub should decide again. Local windows and elapsed scene
durations use different clocks.

## Options considered

- A timer or recurrence library adds a dependency and duplicates window rules
  already covered by the schedule calendar's weekday and daylight-saving tests.
- The existing calendar can supply the next wall-clock boundary. A caller with
  an elapsed clock can compute scene and retry deadlines independently.

## Decision

Reuse the schedule schema and calendar. Return the selected scene, in-memory
cursor and deadline information from a timer-free selector. Retry an exhausted
playlist after five elapsed seconds or at the next window boundary, whichever
comes first.

## Consequences

Fake clocks can exercise missed deadlines without real waits. The activation
PR will own timers and supply wall and monotonic clock readings.
