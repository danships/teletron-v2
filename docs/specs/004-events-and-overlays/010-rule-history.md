# S4-PR10 — Read history and restore rules in MCP

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 10
- Ticket type: Story

## Overview

Add inspection and append-only restore with the existing MCP history conventions.

## Implementation Steps

1. [ ] Test page boundaries, missing and pruned cursors, restore attribution and version provenance, stale guards and concurrent writes.
2. [ ] Register `v1_rule_versions` with `{ruleId,limit?,beforeVersionId?}`, newest first, default 20 and maximum 50. Return metadata and active pointer. Register `v1_rule_get` with `{ruleId,versionId?}`, returning the active or selected retained config and version metadata.
3. [ ] Register `v1_rule_restore` with `{ruleId,versionId,expectedVersionId}`. Revalidate inside the writer just as for apply and append an attributed copy. Return the new active version ID. Reconcile an unknown write outcome using get/history before any retry.

## Acceptance Tests Covered

- AT-EVT07 (authenticated history and restore tools)

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

Reuse sanitized domain results. A missing retained version is unavailable. Guard checking precedes mutation, including restore from the current active version.
