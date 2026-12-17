# S3-PR4 — Preview and author scenes

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 4
- Ticket type: Story

## Overview

Reuse scene authoring checks and storage. Validate a candidate against one granted target and preview its declarative layout before staging or applying.

## Data Model

Extend the `scenes.versions` record with optional `actor` (stable agent UUID or `local-control`). No backfill. Missing actor is reported as null. Existing IDs and numbering remain stable.

## Tool Contracts

Preview and stage take `{name,nodeId,instance,scene}` with the existing web scene schema. Apply also requires `expectedRevision` from display status, using 0 for no static assignment. Ship the status tool with apply.

| Tool               | Result                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `v1_scene_preview` | `{address,scene,frameBytes,staticApplyAllowed}` with parsed scene layout and target checks |
| `v1_scene_stage`   | `{sceneId,versionId}`                                                                      |
| `v1_scene_apply`   | `{sceneId,versionId,revision}`                                                             |

## Implementation Steps

1. [ ] Test live/offline targets, provider validation, oversized frame, strict schema, scheduled conflict, identical apply at the current revision and legacy rows. Race two distinct applies using the same revision. Assert one wins and the stale writer leaves scene history, assignment and delivery untouched. Assert preview has no side effects.
2. [ ] In `scenes/scene-repository.ts`, extract read-only preview through the same queued target, provider and serialized frame checks used by writes. Reuse persisted last-known and live receive limits. Return only normalized layout and metadata. Add actor in `scene-record.ts` and save paths. Interim IPC passes `local-control`.
3. [ ] Register tools in `mcp/scene-tools.ts` with `v1_display_status` as specified in S3-PR5. Within `nodes.run`, read the current assignment and reject stale revisions with `conflict` before any write. Require the guard at MCP ingress and preserve existing IPC apply during overlap. Save content, then assignment, then publish. Report uncertain assignment writes and reconcile via status and replay. Verify stage leaves the wall untouched and run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP04 (preview and authoring)

## Edge Cases & Error Handling

Stage is valid against a scheduled display. Direct apply conflicts there or on a stale revision. Reread status before issuing a new apply. Preview can become stale, so writes always revalidate.

## Security Considerations

Keep existing scene schema ownership and no-code component restrictions. Accept spec data only. Log actor, references, address and outcome without serializing layouts.
