# ADR-064: Reuse node documents for schedule versions

- Status: Proposed
- Date: 2026-12-12
- Deciders: Dan

## Context

[S2-PR3](../specs/002-scheduling/003-persist-schedule-config.md) saves schedules
without changing the display assignment.

## Options considered

- A new schedule entity would require coordinating another document write.
- Extending nodes lets each display store its candidate, active pointer and
  immutable history with one document write.

## Decision

Reuse the node document, local control socket, write queue and scene store.
Apply ADR-034 retention to schedule history and check its scene pins during
scene pruning. Use the existing Zod config parser for files and commands.

## Consequences

Legacy documents need no backfill. Retrying an equal candidate reuses its
version. Activation can update the active pointer and assignment together.
