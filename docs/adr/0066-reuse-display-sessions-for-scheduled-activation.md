# ADR-066: Reuse display sessions for scheduled activation

- Status: Proposed
- Date: 2026-12-12
- Source: [S2-PR5](../specs/002-scheduling/005-activate-scheduled-scenes.md)

## Context

Scheduled displays need to rotate pinned scenes and recover an uncertain assignment write.

## Decision

Reuse local control, the node write queue, playlist selection, scene frames and
visible-scene subscriptions. Store the mode and assignment in the same node
write. Use native timers owned by the current ready display session. After an
uncertain write, resolve delivery from the stored assignment.

## Consequences

Rotation shares static display revisions, frame limits and replay. The playlist
cursor is held in memory and starts from the current window on reconnect.
