# ADR-068: Reuse display sessions for completion

- Status: Proposed
- Date: 2026-12-13
- Source: [Spec 002](../specs/002-scheduling.md) and [S2-PR7](../specs/002-scheduling/007-scene-completion-protocol.md)

## Context

Module completion needs the display's address and delivery revision. Older
nodes and hubs must keep replaying scenes across staggered upgrades.

## Options considered

- Add a separate capability or channel, with its own grants and lifecycle.
- Extend the existing scene messages and use the negotiated session version.

## Decision

Reuse Zod, the current display grant, and the token-scoped session registry.
Send completion metadata in the scene frame and route the completion signal
through the authenticated WebSocket. Use the existing frame limits after
projecting the message to the negotiated version.

## Consequences

Static scenes use the same delivery path. The scheduler can attach a callback
in S2-PR8, which also supplies the renderer integration and advancement policy.
