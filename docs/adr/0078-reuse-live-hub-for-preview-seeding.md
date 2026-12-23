# ADR-078: Reuse the live hub for preview seeding

- Status: Proposed
- Date: 2026-12-23
- Deciders: Dan

## Context

S3-PR8 replaces the preview's local control socket ahead of its removal.
ADR-059's preview still needs to exercise pairing, persistence, delivery and
the public renderer with synthetic data.

## Options considered

- Enable MCP for bootstrap. This would add an agent credential and a privileged
  endpoint solely to seed a clock.
- Populate SQLite directly or serve a static renderer fixture. Both would
  bypass live application behavior, and direct inserts would couple the
  preview to the storage schema.
- Start the shared hub in process and call its node and scene domain operations
  using the same repositories and session registry as the running server.

## Decision

Use the shared hub and domain operations. The preview entry point supplies
an isolated SQLite file, binds the hub to loopback and leaves both control
transports disabled. Preview owns the fixture and removes it and the node cache
after shutting down. ADR-059 continues to govern the renderer and preview
hosting. The production entry point retains its MySQL configuration and
existing control paths for this ticket.

## Consequences

- Preview seeding exercises live persistence and scene delivery with both
  control transports disabled.
- The launcher owns shutdown of the in-process node and hub before fixture
  removal. Renderer shutdown closes outstanding HTTP and SSE connections.
- Revisit the in-process bootstrap if the preview needs a separate hub
  process or additional services.
