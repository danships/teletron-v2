# ADR-069: Reuse scheduler deadlines for module completion

- Status: Proposed
- Date: 2026-12-13
- Source: [Spec 002](../specs/002-scheduling.md) and [S2-PR8](../specs/002-scheduling/008-module-done-duration.md)

## Context

A display can complete a bounded playlist entry early. The hub owns the
deadline and must distinguish a new activation from a replay of the same pin.

## Options considered

- Run a separate completion scheduler with its own deadline and delivery state.
- Reuse the current playlist selector, queued assignment write, and session
  completion handler with one deadline per activation.

## Decision

Use the existing timer to select the next entry at the maximum or at the
latched minimum after a valid early signal. Bind the signal to the current
ready session and delivery revision. Keep active completion deadlines in hub
memory across node reconnects and reuse the saved assignment revision for replay.

## Consequences

Timeout and module completion use the same transition. A process restart
starts a fresh activation when the prior in-memory cursor is absent. No new
dependency is needed.
