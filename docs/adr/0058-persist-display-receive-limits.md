# ADR-058: Persist display receive limits

- Status: Proposed
- Date: 2026-12-07
- Deciders: Dan
- Source: [Spec 001](../specs/001-hub-and-first-display.md), with Dan's direction to retain the last reported limit per display

## Context

The hub validates scene frames against the connected display's JSON receive limit.
When that display disconnects, the session registry loses the limit. An offline
assignment can then pass validation and fail to replay on reconnect.

## Decision

Reuse the SuperSave node document and the existing hub command queue. Store the
last authenticated JSON receive limit in an optional `display_limits` list keyed
by granted display instance. Existing documents can omit it. No schema migration,
lookup table, new dependency or protocol field is needed. An in-memory cache
would lose the information on hub restart.

- Record the limit from a valid authenticated `hello` for each exact granted
  display in the manifest before replay. Skip writes when the value is unchanged.
- For a new assignment, use the lower of the hub cap and the last reported limit
  when available. Before the first report, use the existing 64 KiB hub cap so an
  operator can provision a display before connecting it.
- A later report replaces the saved limit. If a replay frame exceeds the new limit,
  use the existing `4009` configuration error and keep the assignment. The new
  stored limit lets the operator apply a smaller scene while the display is offline.

## Consequences

Offline validation can use the last observed limit after a hub restart. A saved
limit reflects a past connection and does not guarantee a future display will
accept an assigned frame. A reduced limit does not rewrite scene history or
silently replace an assignment.
