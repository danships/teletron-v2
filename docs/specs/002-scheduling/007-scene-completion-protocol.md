# S2-PR7 — Add negotiation and schema for scene completion

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 7
- Ticket type: Story
- Depends on: [S2-PR1](001-scheduling-config.md)

## Overview

Add the shared schema for a module completion signal and establish bounded fallback behavior for mixed protocol versions.

---

## Implementation Steps

1. [ ] Write protocol and mixed-version session tests first. Cover old/new combinations, malformed completion payloads and strictly positive safe-integer revisions.
2. [ ] Extend `packages/protocol/src/display-messages.ts`, the exported session union and version negotiation with the approved 1.1 shape. Validate the optional scene-set module against the scene's module IDs and require address, scene revision and module ID on `display.scene.done`.
3. [ ] Route and validate the sender against the granted current address in the hub session handler. Attach an internal completion callback for the later scheduler task and send completion metadata only when negotiated.
4. [ ] Exercise unchanged Slice 1 scene parsing and resync alongside version negotiation. Keep the current frame size checks and include new metadata when calculating the 1.1 frame size.

## Acceptance Tests Covered

- **AT-SCH09:** Given a negotiated 1.1 session, completion round-trips with
  strict addressing and revision validation. A 1.0 session receives a valid
  Slice 1 scene or compatible fallback and can still use the static path.

## Verification

Run protocol parser and token-scoped session tests, then `pnpm check`.

## Edge Cases & Error Handling

A 1.0 connection lacks completion metadata and uses the entry maximum once the mode is enabled. Reject messages from peers with no negotiated support.

## Security Considerations

Protected path `packages/protocol/`. Use existing address schemas and session grants. Do not treat delivery acknowledgments as completion.
