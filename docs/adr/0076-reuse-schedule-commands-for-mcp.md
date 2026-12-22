# ADR-076: Reuse schedule commands for MCP

- Status: Proposed
- Date: 2026-12-22

## Context

S3-PR6 adds read-only schedule preview and guarded changes while IPC still runs.

## Options considered

- Reuse the calendar, CEL worker, pin validation, node writer queue and activation service.
- Build a separate planner or request journal, which would duplicate validation
  or add another write to reconcile.

## Decision

Reuse the existing schedule services. Store guarded request metadata with
appended candidates in the same node document as the pointers. Compare the
expected pointers inside the shared queue. IPC continues to use unguarded commands.

## Rollout

After the first guarded append, use a hub build that reads and preserves the
new schedule version metadata.
