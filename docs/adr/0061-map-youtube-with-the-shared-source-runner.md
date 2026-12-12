# ADR-061: Map YouTube with the shared source runner

- Status: Proposed
- Date: 2026-12-12
- Deciders: Dan
- Source: [S1-PR12](../specs/001-hub-and-first-display/012-youtube-followers-and-wall-display.md)

## Context

The wall display needs the public subscriber count from one configured channel.

## Options considered

- Native fetch, Zod and the shared source runner already cover requests, validation and refreshes.
- A Google API SDK adds a dependency for a single read-only request.

## Decision

Use the existing stack. Request the subscriber count and visibility flag with a
partial response. Validate the returned shape and send the count with its
rounding flag and retrieval time. Keep credentials and provider errors inside
the hub.

## Consequences

The hub owns a small response mapping. Source scheduling, caching and delivery
continue through the shared runner.
