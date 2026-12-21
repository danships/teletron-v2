# ADR-073: Reuse scene authoring for MCP

- Status: Proposed
- Date: 2026-12-21

## Context

S3-PR4 adds preview, stage and apply while local control remains active.

## Options considered

- Reuse the scene repository, its provider and frame validation, and the node write queue.
- Add an MCP scene writer with its own validation and revision checks. That would duplicate persistence and delivery rules and leave a race with local control.

## Decision

Extend the shared repository with read-only preview and an optional apply guard.
MCP requires the guard at ingress. Local control retains the original arguments.
Persist the author on new versions and reuse existing versions on identical retries.
Project status from the current node record and session registry. Use the existing
SDK and SuperSave APIs.

## Rollout and rollback

The rollout is forward-only for a store once the hub saves its first scene
version with `actor` metadata. Local-control stage or apply can write that
metadata even when MCP is disabled. Older hub binaries whose strict scene
schema rejects `actor` may fail during startup on that store, even if the
version is unassigned. To roll back the hub while keeping the store, use a
build that can read scene versions containing `actor`.
