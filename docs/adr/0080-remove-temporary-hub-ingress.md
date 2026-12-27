# ADR-080: Remove temporary hub ingress

Status: Proposed

- Date: 2026-12-27
- Deciders: Dan

## Context

Spec 003 ends the overlap once the authenticated MCP replacement and wall
recovery are verified on a test hub.

## Options

- Keep the local transport as a fallback. It leaves another runtime writer
  and bypasses the remote authentication and expected-state guards.
- Remove the transport and reuse MCP and the existing hub domain operations.
  Keep the exclusive host command for agent credentials.

## Decision

Remove the local pairing, scene and schedule transport. Reuse the packaged
hub, its shared MCP commands and existing WSS delivery. Recover from MCP
outages by containing the route and restoring a verified compatible build.

## Consequences

Operations depend on authenticated MCP for wall changes. The host can still
maintain agent credentials during a hub outage using the shared lock.
