# ADR-079: Reuse the MCP SDK for wall acceptance

- Status: Proposed
- Date: 2026-12-27
- Deciders: Dan

## Context

The wall and MySQL acceptance suites must exercise the replacement ingress before the local control stack is removed.

## Options considered

- Call the repositories throughout. This preserves storage coverage but misses the authenticated MCP boundary.
- Use the existing SDK through the live hub and inspect repositories for persistence assertions. This exercises the same tool contract as an agent and preserves access to stored state.

## Decision

Reuse SDK Streamable HTTP and the existing disposable MySQL fixtures. Seed historical data through the shared domain or historical document shape so the upgrade case starts with legacy state.

## Consequences

The wall suite still drives the real WebSocket, cache and renderer paths. The MCP client is a test dependency already supplied by the hub.
