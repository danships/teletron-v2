# S2-PR3 — Persist versioned display schedules

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 3
- Ticket type: Story
- Depends on: [S2-PR1](001-scheduling-config.md), [S2-PR2](002-stage-web-scenes.md)

## Overview

Save a pending schedule through local control. Keep the currently applied static scene on screen until the activation task ships.

---

## Implementation Steps

1. [ ] Write isolated SuperSave/MySQL and local IPC tests first. Seed a legacy node document, simulate an interrupted response and check that all still-referenced scene versions survive pruning.
2. [ ] Extend the optional per-instance node document in `db/schema/node.ts` and `nodes/node-record.ts` for timestamped, immutable schedule versions with actor metadata. Follow the shipped document model in [ADR-057](../../adr/0057-supersave-beta-and-persistence-compatibility.md).
3. [ ] Add `schedule.apply` to the same-user control stack to save a JSON config. Validate display grants, resolved scene versions, frame limits and provider requirements in the write queue. Reuse an equal current config on retry.
4. [ ] Use the ADR-034 retention rule, protect any active schedule version, and include fallback and playlist pins from all retained schedule versions in scene pruning. Include scheduled scene references in hub startup provider validation.

## Acceptance Tests Covered

- **AT-SCH04:** Given legacy and scheduled display records, saving a valid
  configuration survives restart while legacy records still load. Invalid
  targets, provider settings, scene versions and frame sizes fail safely.
- **AT-SCH05:** Given saved scheduling history, an idempotent retry leaves
  one version and pruning preserves scene versions still referenced by it.

## Verification

Run the schedule IPC and isolated MySQL tests, then `pnpm check`.

## Edge Cases & Error Handling

Existing node docs need no backfill. Fail before writes on invalid references, and retain extra history if cleanup fails.

## Security Considerations

Use SuperSave repositories only. Report IDs, address and outcomes without printing config, credentials or DB errors.
