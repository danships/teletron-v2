# S3-PR6 — Preview and manage schedules

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 6
- Ticket type: Story

## Overview

Expose pending save and explicit activation through existing scheduling logic. Check the intended candidate in the writer queue so concurrent authors cannot accidentally replace or promote a different schedule. Dan approved guarded save retry in Orca item 66, event `e1250`.

## Tool Contracts

| Tool                  | Arguments                                             | Result                                                                           |
| --------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| `v1_schedule_preview` | `{json,at?}`                                          | `{address,timeZone,at,window,playlist,entries,fallback,activationRequired:true}` |
| `v1_schedule_apply`   | `{json,expectedCandidateVersionId,requestId}`         | `{address,versionId}`                                                            |
| `v1_schedule_enable`  | `{address,versionId}`                                 | `{address,revision}`                                                             |
| `v1_schedule_disable` | `{address,sceneId,versionId,expectedActiveVersionId}` | `{address,revision}`. The expected ID is null when already static.               |

`json` is the schedule JSON text, at most 262,144 UTF-8 bytes including whitespace. `at` is a UTC ISO timestamp, defaulting to hub time. Preview returns the matching window and named playlist or null, that playlist's ordered pins with their duration mode and bounds, whether each has a condition, and the fallback pin. It reports no predicted winner for dynamic entries. A gap has empty entries and the configured fallback.

### Guarded save and reconciliation

Read `v1_display_status` for the address in `json`. Pass its `candidateVersionId` as the required `expectedCandidateVersionId` (UUID), or pass `null` when the field is absent. Generate a new UUID `requestId` for each save intent and retain the original arguments for retry. PR6 extends display status with `candidateSaveRequestId` when the current candidate came from a guarded save by the authenticated caller. Legacy, IPC and restored candidates omit that field.

An appended version records optional `save_request_id` and `save_expected_candidate_version_id` (UUID or null) alongside the existing actor. Persist that metadata, the version and the candidate pointer together in the node document. Under the existing writer queue, read the current candidate for the addressed display. If a recorded request ID for that actor belongs to the current candidate and matches the original expectation and normalized config, return the candidate ID without writing. Any other reuse of a recorded request ID for that actor returns `conflict`.

For an unrecorded request ID, require the current candidate ID (or absence) to match the supplied expectation. A mismatch returns `conflict`. Saves that pass the guard use existing CEL, target and pin validation. If the normalized config is identical to the current candidate, return its ID without writing or recording the new request ID. Later calls using that unrecorded ID are subject to the usual candidate guard. The active pointer is unaffected.

After a lost response or `outcome_unknown`, read display status. If it still shows the original expectation or reports this save's `candidateSaveRequestId`, resend the original arguments for the queued check. If it shows a different candidate, stop and surface a conflict. Keep the original expectation on retries so a replacement between status and retry also conflicts. This procedure uses PR6 display status and apply contracts.

## Implementation Steps

1. [ ] Add MySQL/MCP tests for size, schema, CEL and missing/oversize pins, read-only preview, saved candidate without activation, enable races, disable and identical save. Verify omission of the expectation is invalid, and `null` saves when no candidate exists and conflicts when another save wins. Lose a committed response, reconcile using display status, and retry with the original arguments. Assert the original version ID and unchanged version count. Replace the candidate with another agent's save between status and retry and assert `conflict`, unchanged history and the replacement pointer intact.
2. [ ] Reuse `parseScheduleConfigJson`, `expressionWorker.validate`, `validateScheduleTarget` and `createScheduleCalendar.match` in a read-only helper in `scheduling/schedule-command.ts`. Preserve the existing compile budget, local completion binding and provider/frame limits. Share queued validation with apply. Replace hardcoded schedule actor with a parameter and pass `local-control` in IPC.
3. [ ] Extend `ScheduleActivation.enable` and `disable` with expected candidate and active IDs respectively. Require them at MCP ingress and compare inside the writer queue before selecting or saving. Preserve the IPC behavior during overlap. Leave `disable` atomic for static assignment and active pointer, with candidate/history intact. Register tools in `mcp/schedule-tools.ts`.
4. [ ] Verify revision/replay on the existing wall fixture and run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP05 (preview, save, enable and disable)

## Edge Cases & Error Handling

Busy CEL validation and uncertain commits return sanitized errors. Use display status to reconcile pointers and revision. Schedule save acknowledges the saved candidate. Disable preserves saved done history subject to normal retention.

## Security Considerations

Preview compiles/type-checks CEL without subscribing to sources or evaluating against private values. Tool input cannot address local files or inject an actor. Audit save/enable/disable actor, address, references and outcome.
