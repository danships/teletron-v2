# S4-PR2 — Bind webhook source values

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 2
- Ticket type: Story

## Overview

Expose `webhook.<id>` in the shared scene schema and the existing hub cache/subscription path.

## Implementation Steps

1. [ ] Test source resolution, initial snapshot, fresh posts, subscriber cleanup and mixed versions. Include a takeover and resume with the same logical display.
2. [ ] Admit configured IDs only in scene authoring. For this source, allow only text/big-number data leaves bound to `value`, using the existing component tree. Feed accepted values to visible subscribers using existing data revisions and frame checks. An unset source uses the existing missing-data presentation.
3. [ ] Negotiate 1.2 for the new scene source vocabulary. Project each affected module for 1.0/1.1 to a local literal placeholder with the same placement and module ID. Exclude its webhook snapshot and updates. Validate the projected frame and retain scheduling and completion semantics.
4. [ ] Send a full scene snapshot on ready/resync for an affected scene when its wire representation may differ from the cache. Let the updated node reconcile the equal-revision snapshot once at that session boundary. Keep same-revision protection during normal live delivery.

## Acceptance Tests Covered

- AT-EVT02

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

This touches `packages/protocol/`. Use the existing node receive limits. Test that webhook values never enter the legacy scene representation or a non-subscribing session.
