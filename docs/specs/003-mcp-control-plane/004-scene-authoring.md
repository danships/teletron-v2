# S3-PR4 — Preview and author scenes

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 4
- Ticket type: Story

## Overview

Reuse scene authoring checks and storage. Validate a candidate against one granted target and preview its declarative layout before staging or applying.

## Data Model

Extend the `scenes.versions` record with optional `actor` (stable agent UUID or `local-control`). No backfill. Missing actor is reported as null. Existing IDs and numbering remain stable.

## Tool Contracts

All three tools take `{name,nodeId,instance,scene}` with the existing web scene schema.

| Tool               | Result                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `v1_scene_preview` | `{address,scene,frameBytes,staticApplyAllowed}` with parsed scene layout and target checks |
| `v1_scene_stage`   | `{sceneId,versionId}`                                                                      |
| `v1_scene_apply`   | `{sceneId,versionId,revision}`                                                             |

## Implementation Steps

1. [ ] Test live/offline targets, provider validation, oversized frame, strict schema, scheduled conflict, identical retry and prior rows without actor. Assert preview changes no persistent or live state.
2. [ ] In `scenes/scene-repository.ts`, extract read-only preview through the same queued target, provider and serialized frame checks used by writes. Reuse persisted last-known and live receive limits. Return only normalized layout and metadata. Add actor in `scene-record.ts` and save paths. Interim IPC passes `local-control`.
3. [ ] Register typed scene tools in `mcp/scene-tools.ts`. Save content first, then assignment, then publish. On uncertain assignment write, report it and let existing recovery/replay reread. Confirm stage has no effect on existing static or scheduled wall. Run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP04 (preview and authoring)

## Edge Cases & Error Handling

Stage is valid against a scheduled display. Direct apply yields conflict there. Preview can become stale, so writes always revalidate.

## Security Considerations

Keep existing scene schema ownership and no-code component restrictions. Accept spec data only. Log actor, references, address and outcome without serializing layouts.
