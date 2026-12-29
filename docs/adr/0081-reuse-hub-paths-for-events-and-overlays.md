# ADR-081: Reuse hub paths for events and overlays

- Status: Proposed
- Date: 2026-12-29
- Deciders: Dan
- Source: [Spec 004](../specs/004-events-and-overlays.md)

## Context

The first webhook needs to act as a source and an event producer. A scheduled Pi needs to recover its current overlay through its existing connection.

## Options considered

- Reuse the hub's HTTP listener and bounded request handling, cache/subscription path, SuperSave, writer queue, MCP command conventions and negotiated display session. Build a small in-process dispatcher and per-display priority stack.
- Add a broker and a separate webhook process. This introduces another deployment, delivery guarantees and a bridge to the existing hub cache for a single producer and one consumer.
- Represent overlays as temporary scene assignments. That would make alert expiry and preemption compete with scheduler scene revisions, data subscriptions and the base disk cache.

## Decision

Use the existing hub and node paths. Keep event matching and timed stack transitions in the hub. Deliver the top overlay as independent current state and render it with the existing web text component. Reuse existing bounded schema validation and add no dependencies.

## Consequences

The hub persists stack state and handles time and ordering. The Pi renders one overlay, expires it locally and reconciles on reconnect. An external broker becomes relevant if independent processes require durable event delivery.
