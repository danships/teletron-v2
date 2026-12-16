# S3-PR7 — Restore schedule history

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 7
- Ticket type: Story

## Overview

Inspect retained schedule versions and copy a previous version into a new candidate. Explicit enable remains the only promotion step.

## Data Model

Add optional UUID `restored_from_version_id` to `scheduleVersionSchema` in `scheduling/schedule-record.ts`. Keep existing candidate, active and history representation.

## Tool Contracts

| Tool                   | Arguments                                        | Result                                                                        |
| ---------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------- |
| `v1_schedule_history`  | `{address,limit?,beforeVersionId?}`              | Page of `{versionId,actor,createdAt,restoredFromVersionId?,candidate,active}` |
| `v1_schedule_get`      | `{address,versionId}`                            | History metadata plus `{config}`                                              |
| `v1_schedule_rollback` | `{address,versionId,expectedCandidateVersionId}` | `{address,versionId}` with the newly staged UUID                              |

## Implementation Steps

1. [ ] Test restart and concurrent candidate changes, inactive historical restoration, missing pins, immutable source/active version, no activation, provenance and retention of referenced scene pins.
2. [ ] Read and project the per-address record and use the shared history pagination. In `schedule-command.ts`, reuse the queued CEL and pin validation path for rollback. Require the candidate ID to match and source ID to belong to that address. Append the new candidate even when config is equal. Save one node document, retaining the active version, candidate, last 20 and recent history.
3. [ ] Register history and rollback on `mcp/schedule-tools.ts`; then verify explicit enable, disabled static recovery and rejection of the old candidate. Run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP05 (history and rollback)

## Edge Cases & Error Handling

On a lost response, inspect the candidate and provenance before retrying. Old candidate IDs conflict. Restoring a fixed version leaves newer completion variants in retained history and does not permit a downgrade.

## Security Considerations

Require existing display and pin checks on every write. Return config only for explicit get and use safe reference and actor fields in audits.
