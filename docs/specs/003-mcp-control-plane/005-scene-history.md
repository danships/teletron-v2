# S3-PR5 — Restore scene history

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 5
- Ticket type: Story

## Overview

Expose retained scene history and static assignment state. Reuse a historical specification to issue a fresh immutable rollback version under current validation and target state.

## Data Model

Add optional UUID `restored_from_version_id` to an embedded scene version. It is provenance, with no retention pin.

## Tool Contracts

| Tool                | Arguments                                      | Result                                                                                               |
| ------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `v1_display_status` | `{address}`                                    | `{address,ready,assignment:null\|{sceneId,versionId,revision},candidateVersionId?,activeVersionId?}` |
| `v1_scene_find`     | `{name}`                                       | `{sceneId,latestVersionId}` for a staged or assigned scene                                           |
| `v1_scene_history`  | `{sceneId,limit?,beforeVersionId?}`            | Page of `{versionId,version,actor,createdAt,restoredFromVersionId?}`                                 |
| `v1_scene_get`      | `{sceneId,versionId}`                          | History metadata plus `{scene}`                                                                      |
| `v1_scene_rollback` | `{sceneId,versionId,address,expectedRevision}` | `{sceneId,versionId,revision}`. Expected revision is positive, or 0 for no assignment.               |

## Implementation Steps

1. [ ] Cover qualifying and prunable history, old pinned versions, disappeared cursors and stale or scheduled rollback. Test a commit followed by a response or publish failure, and same-target retry after rereading state.
2. [ ] Add projected status/history/get queries and pinned rollback in `scenes/scene-repository.ts` and small colocated helpers. Under `nodes.run`, resolve the source UUID within its scene, check expected assignment revision, enforce static mode and validate the spec and frame. Append an attributed copy even when the previous latest spec matches. Reuse assignment persistence and delivery with a higher revision.
3. [ ] Mark a forced rollback version with provenance. On retry after an interrupted assignment, reuse the latest matching unassigned rollback copy only if its source and actor match and it was created by the same rollback target and expected revision. Store that tuple as optional rollback metadata. Preserve all references via current pruning.
4. [ ] Run history and replay tests plus `pnpm check`.

## Acceptance Tests Covered

- AT-MCP04 (history and rollback)

## Edge Cases & Error Handling

Stale expected revisions fail before a new write. After an ambiguous stage, look up the scene by name and verify the saved content by version. After an ambiguous apply or rollback, inspect display status and history. A rollback source can be pruned later once it is outside retention and unreferenced.

## Security Considerations

Project only validated documents and metadata. Rollback revalidates the target and current provider configuration under authenticated attribution.
