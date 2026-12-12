# ADR-062: Reuse Slice 1 delivery for scheduling

- Status: Proposed
- Date: 2026-12-12
- Deciders: Dan
- Source: [Spec 002](../specs/002-scheduling.md) and [ADR-040](0040-reuse-libraries-do-not-adopt-platforms.md)

## Context

Slice 2 adds wall playlist decisions based on local calendar time, cached data
and bounded entry durations. Slice 1 already delivers a selected scene,
maintains subscriptions and resumes display state.

## Options considered

- A job scheduler or workflow platform would duplicate per-display cursor,
  source and delivery lifecycle decisions in a second state model.
- Native time-zone formatting and timers fit named weekday windows. Verify both
  DST transitions with controlled time before relying on them.
- An expression library such as JSONata is a candidate under ADR-026. Compare
  constrained evaluation, current Node compatibility, runtime and memory limits,
  dependency footprint and safe input/output handling. A bespoke grammar would
  make all those checks Teletron's responsibility.

## Proposed decision

Keep selection and activation in the hub. Reuse Zod, SuperSave, the single
writer, immutable scene versions, the source runner and the existing display
session. Use native calendar/time APIs if the fixture evidence supports them.
Select one small expression engine at the expression task gate. Require a
reproducible bounded-evaluation test before incorporating the library.

## Consequences

Static displays keep their current path. Scheduling shares delivery revisions
and cache semantics. The only proposed wire addition supports the module-done
duration. Approval of this ADR leaves the package choice open for evidence.
