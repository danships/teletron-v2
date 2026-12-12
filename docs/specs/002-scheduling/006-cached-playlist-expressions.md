# S2-PR6 — Evaluate playlist conditions and dynamic durations

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 6
- Ticket type: Story
- Depends on: [S2-PR5](005-activate-scheduled-scenes.md)

## Overview

Add one hub-owned expression evaluator for cached-data conditions and bounded expression durations.

---

## Implementation Steps

1. [ ] Record the selected library and runtime limit evidence against [ADR-062](../../adr/0062-reuse-slice-1-delivery-for-scheduling.md). Begin runtime integration after the language and exposed inputs are approved.
2. [ ] Write source-runner and selection tests before adding evaluator code. Expose a read-only projection of already sanitized, fresh cache values and test that expression evaluation makes zero new provider calls or subscriptions.
3. [ ] Extend the config schema with optional conditions and an expression duration variant. Validate expressions at authoring time. Bound evaluation and treat invalid typing, errors and unavailable cache data as entry skips. Clamp finite millisecond results to the entry bounds.
4. [ ] Feed evaluation results into selection with an activation guard so a superseded asynchronous result cannot publish. Exercise fallback after all skips and recovery after an already visible scene supplies fresh cache data.

## Acceptance Tests Covered

- **AT-SCH08:** Given conditions and expression durations, evaluation uses
  cached inputs only. Missing, stale, invalid or failed results skip entries as
  specified and finite durations stay within bounds.

## Verification

Run evaluator, selector and source subscription tests, including adversarial bounds, then `pnpm check`.

## Edge Cases & Error Handling

Cold condition-only sources can stay cold. Test stale observations and multiple entries referencing the same cached source.

## Security Considerations

Provide data values only. Exclude credentials, environment, filesystem and network access. Emit safe failure categories.
