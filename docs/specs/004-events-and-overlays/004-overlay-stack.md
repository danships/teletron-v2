# S4-PR4 — Select and time the overlay stack

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 4
- Ticket type: Story

## Overview

Implement and fake-time test the hub's per-address transition logic before wiring delivery.

## Implementation Steps

1. [ ] Test interruption, equal-priority FIFO, resume, coincident deadlines, expiry during interruption, escalation and overflow.
2. [ ] Use priorities 1–100, display time 1–120 seconds, and event-relative expiry between display time and 10 minutes. An optional escalation adds one priority point per configured interval of at least five seconds while never shown, up to a ceiling above base priority and at most 100. Use original admission time and ordering for interrupted entries.
3. [ ] At each arrival or deadline, discard expired entries and finish any current entry that used its display budget before choosing the highest-ranked waiting entry. A waiting entry preempts current only when strictly higher. Freeze effective priority on first display and save remaining display time on interruption.
4. [ ] Bound each display to one current and 16 waiting. If a transition leaves too many waiting, discard the lowest effective priority, newest first on a tie. Expose one next deadline for completion, expiry or escalation using the hub clock.

## Acceptance Tests Covered

- AT-EVT04

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

Test expiry at the exact boundary and ensure a queued entry cannot gain display time through rescheduling.
