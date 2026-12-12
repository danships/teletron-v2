# ADR-063: Reuse local scene writes for staging

- Status: Proposed
- Date: 2026-12-12
- Deciders: Dan

## Context

[S2-PR2](../specs/002-scheduling/002-stage-web-scenes.md) needs immutable scene
references for schedule authoring. [ADR-062](0062-reuse-slice-1-delivery-for-scheduling.md)
already selects the Slice 1 scene store and single writer.

## Options considered

- Apply each candidate scene to obtain an ID. This would replace the current display assignment.
- Build a separate draft store. This would duplicate validation and require later promotion into the scene repository.
- Add staging to the existing same-user control and version-save path.

## Decision

Reuse local control, display validation, the write queue and the existing scene
history. Return the scene and version IDs from staging and use the latest equal
version for retries.

## Consequences

The display keeps its current assignment and source subscriptions while scenes
are staged. Schedule saves will resolve the staged references again.
