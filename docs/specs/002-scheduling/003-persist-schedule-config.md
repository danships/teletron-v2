# S2-PR3 — Persist versioned display schedules

- Parent spec: [Spec 002](../002-scheduling.md)
- Slice PR: 3
- Ticket type: Story
- Depends on: [S2-PR1](001-scheduling-config.md), [S2-PR2](002-stage-web-scenes.md)

## Overview

Save a pending schedule through local control. Keep the currently applied static scene on screen until the activation task ships.

---

## Implementation Steps

1. [ ] Write isolated SuperSave/MySQL, local IPC and schedule apply CLI tests first. Seed a legacy node document and simulate an interrupted response. Verify that missing provider settings block startup for live or active scene references, while inactive references allow startup and retain their scene pins through pruning.
2. [ ] Extend the optional per-instance node document in `db/schema/node.ts` and `nodes/node-record.ts` for timestamped, immutable schedule versions with actor metadata. Follow the shipped document model in [ADR-057](../../adr/0057-supersave-beta-and-persistence-compatibility.md).
3. [ ] Add a schedule apply command in `apps/hub/src/schedule-cli.ts` that reads a local JSON file and sends `schedule.apply` over the same-user control socket. Validate display grants, resolved scene versions, frame limits and provider requirements in the hub write queue. Reuse an equal saved candidate on retry.
4. [ ] At hub startup, validate provider settings for live assignments and all scenes referenced by active schedules. Leave inactive candidates and history out of startup validation. Require provider revalidation before a candidate is promoted in the [activation plan](005-activate-scheduled-scenes.md).
5. [ ] Use the ADR-034 retention rule and protect any active schedule version. When pruning scenes, protect fallback and playlist pins from every retained schedule version, including inactive candidates and history.

## Acceptance Tests Covered

- **AT-SCH04:** Given legacy and scheduled display records, saving a valid
  configuration survives restart while legacy records still load. Invalid
  targets, provider settings, scene versions and frame sizes fail safely.
- **AT-SCH05:** Given saved scheduling history, an idempotent retry leaves
  one version and pruning preserves scene versions still referenced by it.

## Verification

Run the schedule apply CLI, IPC and isolated MySQL tests, then `pnpm check`.

## Edge Cases & Error Handling

Existing node docs need no backfill. Fail before writes on invalid references, and retain extra history if cleanup fails.

## Security Considerations

Use SuperSave repositories only. Report IDs, address and outcomes without printing config, credentials or DB errors.
