# S4-PR8 — Persist overlay stacks and recover delivery

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 8
- Ticket type: Story

## Overview

Connect the accepted event to configured rules, durable stack transitions and the current display session.

## Implementation Steps

1. [ ] Test policy changes, overlapping targets, disconnect, timer and write failure, restart with elapsed active time, expired waiting entries, and explicit clear on empty resync.
2. [ ] Wire the resolver and stack into hub startup and the writer queue. Add `display_overlay_stacks` keyed by address, with ordered entries holding rule version, event/overlay ID, category, original selectors, literal content, timing, priority and frozen priority when shown. Keep current start/deadline and remaining display budgets.
3. [ ] Commit each address transition before publishing its new snapshot. Failed writes preserve the committed state, surface a sanitized failure and retry due reconciliation using the hub queue. The client deadline still applies. Never redispatch an admitted webhook on recovery.
4. [ ] Reload stack records and current policies before live dispatch. Recompute from hub time, drop ineligible or expired entries and arm the next deadline. Keep queues advancing during a display disconnect. On reconnect/resync send only the eligible current snapshot or clear, and bind delivery to the current ready 1.3 session and its frame limit.
5. [ ] Serialize policy edits with admissions and timers. Re-evaluate the edited address against its stored entry's original selectors and category, including on restart. Clear or promote immediately when the current entry becomes ineligible.

## Acceptance Tests Covered

- AT-EVT03 (live targeting and delivery), AT-EVT06 (durable recovery, clear and policy changes)

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

This touches `apps/hub/src/db/schema/`. Keep snapshots out of legacy sessions. Validate frame size again when a different node takes over an address.
