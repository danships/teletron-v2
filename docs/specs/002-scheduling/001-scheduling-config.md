# S2-PR1 — Validate scheduling configuration

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 1
- Ticket type: Story
- Depends on: Approved Spec 002

## Overview

Define the hub-only scheduling config and weekday window matcher. This PR adds validated input and deterministic calendar queries for later scheduling tasks.

---

## Implementation Steps

1. [ ] Write the schema and calendar fixtures in `apps/hub/src/scheduling/` first. Use UTC instants with an explicit IANA zone, including both DST changes, and set the host zone differently in a fixture.
2. [ ] Add a strict Zod config schema with inferred types. A config targets one capability address and contains the time zone, required fallback scene/version reference, named playlists and named weekday windows. Require unique names and valid playlist references.
3. [ ] Define the fixed duration variant first. Validate positive safe-integer milliseconds and ordered minimum/maximum bounds. Cap the UTF-8 JSON file at 256 KiB (262,144 bytes) before decoding, each config at 64 windows and each playlist at 64 entries.
4. [ ] Implement matching and next-boundary lookup in `schedule-calendar.ts`. Use half-open local intervals with `24:00` allowed only at the end. Reject overlapping and unsplit overnight windows.

## Acceptance Tests Covered

- **AT-SCH01:** Given invalid or overlapping windows, invalid references
  within a config, a missing fallback or invalid duration bounds, validation
  rejects the plan and leaves the previous configuration untouched.
- **AT-SCH02:** Given a weekday fixture including DST transitions, selection
  matches the local window at its start and stops at its end.

## Verification

Run targeted schedule schema/calendar tests, then `pnpm check`.

## Edge Cases & Error Handling

Cover adjacent windows, empty calendar gaps, invalid zones and a repeated local hour with two real UTC instants.

## Security Considerations

Keep these schemas in the hub. Reject unknown keys and avoid logging input documents.
