# ADR-070: Reuse first-display fixtures for scheduled wall acceptance

- Status: Proposed
- Date: 2026-12-16
- Source: [Spec 002](../specs/002-scheduling.md) and [S2-PR9](../specs/002-scheduling/009-scheduled-wall-display.md)

## Context

S2-PR9 needs evidence that scheduling works across MySQL, the local control
socket, the paired WebSocket session and the node's kiosk renderer.

## Decision

Reuse the first-display MySQL, provider and SSE fixtures. Run the existing
schedule CLI and the kiosk script with a DOM and an SSE event adapter. Use
controlled time at scheduler and renderer boundaries. Keep Pi/Chromium and
Caddy smoke as a separate deployment check.

## Consequences

CI exercises the shipped scheduling, persistence and delivery paths without
provider credentials or hardware. Pi/Caddy sign-off still requires an authorized
test deployment and physical observations.
