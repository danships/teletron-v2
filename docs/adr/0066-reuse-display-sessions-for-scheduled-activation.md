# ADR-066: Reuse display sessions for scheduled activation

- Status: Proposed
- Date: 2026-12-12
- Deciders: Dan
- Source: [S2-PR5](../specs/002-scheduling/005-activate-scheduled-scenes.md)

## Context

Scheduled displays need to rotate pinned scenes and recover an uncertain assignment write.

## Options considered

- Reuse display sessions to share delivery, receive limits and replay with static scenes.
- Use a separate scheduler and publisher, which would duplicate session and delivery state.

## Decision

Use local control and the node write queue to save the mode and assignment together.
Use native timers owned by the ready display session and reuse its source subscriptions.
After an uncertain write, resolve delivery from the stored assignment.

## Consequences

Rotation shares static display revisions and replay. The in-memory cursor starts from the current window on reconnect.
