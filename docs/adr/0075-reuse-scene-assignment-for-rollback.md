# ADR-075: Reuse scene assignment for rollback

- Status: Proposed
- Date: 2026-12-22

## Context

S3-PR5 needs to recover from an interrupted write between the scene and node
documents and from a lost acknowledgement after both writes.

## Options considered

- Reuse the scene repository, writer queue, validation, retention and delivery.
- Add a separate durable request journal. It would duplicate rollback identity
  and introduce another write to reconcile.

## Decision

Keep the authenticated rollback tuple on the appended scene version. Reconcile
against the current static assignment before looking up the source. When only
content was saved, apply the latest matching copy at the original revision after
current validation. The tuple does not pin the source. Use the existing
repository reads and project bounded pages at the hub boundary.

## Rollout

Extend ADR-073's forward-only rollout. After the first rollback is written,
recover with a hub build that reads and preserves the rollback fields.
