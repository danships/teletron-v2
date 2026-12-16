# S3-PR5 — Restore scene history

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 5
- Ticket type: Story

## Overview

Expose retained scene history and static assignment state. Reuse a historical specification to issue a fresh immutable rollback version under current validation and target state.

## Data Model

Add optional UUID `restored_from_version_id` and rollback target address and expected revision to an embedded scene version. Together with its actor, these identify the original rollback within that scene and create no retention pin.

## Tool Contracts

| Tool                | Arguments                                      | Result                                                                                                          |
| ------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `v1_display_status` | `{address}`                                    | `{address,ready,assignment:null\|{sceneId,versionId,revision},candidateVersionId?,activeVersionId?}`            |
| `v1_scene_find`     | `{name}`                                       | `{sceneId,latestVersionId}` for any retained scene, including unassigned scenes                                 |
| `v1_scene_history`  | `{sceneId,limit?,beforeVersionId?}`            | Page of `{versionId,version,actor,createdAt,restoredFromVersionId?,rollbackAddress?,rollbackExpectedRevision?}` |
| `v1_scene_get`      | `{sceneId,versionId}`                          | History metadata plus `{scene}`                                                                                 |
| `v1_scene_rollback` | `{sceneId,versionId,address,expectedRevision}` | `{sceneId,versionId,revision}`. Expected revision is positive, or 0 for no assignment.                          |

## Implementation Steps

1. [ ] Test retained unassigned lookup, pruning, pins, cursors and stale or scheduled rollback. Inject content-only commit and assignment commit followed by response/publish failure. Retry with original arguments and assert one copy and one assignment revision. Test an intervening assignment and mismatched provenance returning conflict.
2. [ ] Add projected name/history/get queries and pinned rollback in `scenes/scene-repository.ts`. Under `nodes.run`, check static mode and reconcile current assignment as below. For a new write, check expected revision, resolve the retained source in its scene and revalidate the target, spec and frame. Append an attributed copy even when the previous latest spec matches. Reuse assignment persistence, monotonic revision and delivery.
3. [ ] Match retries by original source version, actor, target and expected revision. If the current static assignment points to that copy at `expectedRevision + 1`, return its IDs and revision before checking for stale input or looking up the source. Otherwise enforce the original revision guard and reuse the latest matching unassigned copy after revalidation. Preserve references via current pruning.
4. [ ] Run history and replay tests plus `pnpm check`.

## Acceptance Tests Covered

- AT-MCP04 (history and rollback)

## Edge Cases & Error Handling

After an ambiguous stage, verify the saved content by name and version. After ambiguous apply or rollback, inspect display status and history. Expose the rollback tuple in history for reconciliation. A later assignment or schedule activation blocks replay. Committed rollback reconciliation leaves delivery to existing resync. Unreferenced rollback sources can age out.

## Security Considerations

Project only validated documents and metadata. Rollback revalidates the target and current provider configuration under authenticated attribution.
