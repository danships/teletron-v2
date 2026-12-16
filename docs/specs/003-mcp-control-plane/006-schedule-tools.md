# S3-PR6 — Preview and manage schedules

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 6
- Ticket type: Story

## Overview

Expose pending save and explicit activation through existing scheduling logic. Check the intended candidate in the write queue so a concurrent author cannot accidentally promote a different schedule.

## Tool Contracts

| Tool                  | Arguments                                             | Result                                                                           |
| --------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| `v1_schedule_preview` | `{json,at?}`                                          | `{address,timeZone,at,window,playlist,entries,fallback,activationRequired:true}` |
| `v1_schedule_apply`   | `{json}`                                              | `{address,versionId}`                                                            |
| `v1_schedule_enable`  | `{address,versionId}`                                 | `{address,revision}`                                                             |
| `v1_schedule_disable` | `{address,sceneId,versionId,expectedActiveVersionId}` | `{address,revision}`. The expected ID is null when already static.               |

`json` is the schedule JSON text, at most 262,144 UTF-8 bytes including whitespace. `at` is a UTC ISO timestamp, defaulting to hub time. Preview returns the matching window and named playlist or null, that playlist's ordered pins with their duration mode and bounds, whether each has a condition, and the fallback pin. It reports no predicted winner for dynamic entries. A gap has empty entries and the configured fallback.

## Implementation Steps

1. [ ] Add MySQL/MCP tests for size, schema, CEL and missing/oversize pins, no side effects on preview, saved candidate without activation, candidate races, disable and identical retry.
2. [ ] Reuse `parseScheduleConfigJson`, `expressionWorker.validate`, `validateScheduleTarget` and `createScheduleCalendar.match` in a read-only helper in `scheduling/schedule-command.ts`. Preserve the existing compile budget, local completion binding and provider/frame limits. Share queued validation with apply. Replace hardcoded schedule actor with a parameter and pass `local-control` in IPC.
3. [ ] Extend `ScheduleActivation.enable` and `disable` with expected candidate and active IDs respectively. Require them at MCP ingress and compare inside the writer queue before selecting or saving. Preserve the IPC behavior during overlap. Leave `disable` atomic for static assignment and active pointer, with candidate/history intact. Register tools in `mcp/schedule-tools.ts`.
4. [ ] Verify revision/replay on the existing wall fixture and run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP05 (preview, save, enable and disable)

## Edge Cases & Error Handling

Busy CEL validation and uncertain commits return sanitized errors. Use display status to reconcile pointers/revision. Schedule save does not claim delivery. Disable preserves saved done history subject to normal retention.

## Security Considerations

Preview compiles/type-checks CEL without subscribing to sources or evaluating against private values. Tool input cannot address local files or inject an actor. Audit save/enable/disable actor, address, references and outcome.
