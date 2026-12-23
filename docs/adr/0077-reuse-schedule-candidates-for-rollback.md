# ADR-077: Reuse schedule candidates for rollback

- Status: Proposed
- Date: 2026-12-23

## Context

S3-PR7 restores retained schedule content while the current display keeps running.

## Options considered

- Reuse the node document, guarded schedule writer, validation and retention.
- Store restores separately or promote the source pointer, requiring separate
  reconciliation or skipping the explicit enable step.

## Decision

Append an attributed candidate with a new UUID and source UUID in one node write.
Use the shared version pagination for history. After a lost response, inspect the
current candidate. Its actor and source describe the candidate. They cannot
identify the request that created it. Keep the original expected candidate ID on
any retry. If the original rollback outcome cannot be established, stop that
workflow. Enabling the candidate discovered during recovery requires a fresh
explicit decision. Retention can remove the source because the copy is
self-contained. Pin retention continues to cover every retained schedule.

## Consequences

Use a recovery build that preserves the stored provenance and completion data.
Normal history expiration does not remove the forward-only recovery requirement.
