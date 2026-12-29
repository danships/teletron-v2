# S4-PR7 — Persist rules and display policy

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 7
- Ticket type: Story

## Overview

Add rule history and display event policy through the existing database and write queue.

## Implementation Steps

1. [ ] Add repository tests for empty upgrade, concurrent expected-version writes, bounds, retention and restore provenance.
2. [ ] Add SuperSave schemas at `apps/hub/src/db/schema/`. Use one `rules` document per stable rule ID with active version ID and versions holding immutable config, UUID, timestamp, actor and optional restored-from ID. Compare expected version or explicit null in the writer queue. Identical ordinary applies return the existing ID.
3. [ ] Add one `display_event_policies` record per capability address with tags, accepted categories and a monotonic revision. Validate that the display address is known. Compare expected revision or explicit null in the writer queue. Identical writes reuse the revision.
4. [ ] Keep the active version, newest 20 and all versions in the last 30 days. Record rollback as a new version referencing the retained source. Disable via an enabled-false config.

## Acceptance Tests Covered

- AT-EVT07 (repository validation, guards, attribution, retention and restore provenance)

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

Use additive schemas with empty defaults. Attribute writes to the authenticated actor supplied by the hub command boundary. Keep records independent of node tokens and schedule history.
