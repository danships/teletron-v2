# S2-PR2 — Stage immutable web scene versions

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 2
- Ticket type: Story
- Depends on: Approved Spec 002

## Overview

Add the local scene staging operation needed to collect playlist and fallback scenes without taking over a display.

---

## Implementation Steps

1. [ ] Write control and scene repository tests first. Cover staging a new scene, retrying an equal spec, and an ungranted instance or oversize frame.
2. [ ] Extend `apps/hub/src/scene-cli.ts` and the existing `control/` request and handlers with `scene.stage`, taking the same scene file and display target as `scene.apply` and returning scene/version IDs.
3. [ ] Factor the common normalized scene validation and version-save operation out of `scenes/scene-repository.ts`. Reuse grant, provider and last-reported receive-limit validation and the same write queue.
4. [ ] Keep assignment, publication and source subscriptions out of the stage operation. Exercise `scene.apply` through the existing control tests to preserve static behavior.

## Acceptance Tests Covered

- **AT-SCH03:** Given a valid web scene and a granted target, staging
  returns an immutable version reference without changing the displayed scene.

## Verification

Run the scene control and repository tests, then `pnpm check`.

## Edge Cases & Error Handling

A stage can commit without a client response. An identical retry reuses the saved version. Resolve references again when saving a schedule.

## Security Considerations

Use the same-user control socket. Redact source settings and keep raw scene JSON out of audit logs.
