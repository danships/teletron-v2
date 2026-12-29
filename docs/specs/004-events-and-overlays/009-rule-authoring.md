# S4-PR9 — Preview and author rules in MCP

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 9
- Ticket type: Story

## Overview

Expose the existing domain commands through the authenticated Slice 3 MCP transport.

## Implementation Steps

1. [ ] Test tool discovery, authentication, read-only preview, policy revision conflicts, schema failures, identical saves and conflicting concurrent applies.
2. [ ] Register `v1_rule_preview` with `{config,event:{type,category}}` returning eligibility and timing. Register `v1_rule_apply` with `{ruleId,config,expectedVersionId}` returning the active version ID. Null expectation means creation. Use enabled false for disable and a fresh guarded apply for re-enable.
3. [ ] Register `v1_display_event_policy_get` with `{address}` and `v1_display_event_policy_set` with `{address,tags,acceptedCategories,expectedRevision}`. Get returns current policy and revision or null revision with empty lists. Set returns the saved revision.
4. [ ] Use closed schemas and the existing MCP results and writer queue. Preview uses the runtime resolver without publishing events or starting timers. Mutations validate again in the queued path.

## Acceptance Tests Covered

- AT-EVT07 (authenticated preview, apply, disable and policy tools)

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

Use the authenticated actor and sanitized errors. Audit actor, stable IDs and outcome. Never echo webhook credentials or request bodies.
