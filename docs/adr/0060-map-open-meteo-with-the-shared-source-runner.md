# ADR-060: Map Open-Meteo with the shared source runner

- Status: Proposed
- Date: 2026-12-11
- Deciders: Dan
- Source: [S1-PR11](../specs/001-hub-and-first-display/011-open-meteo-weather.md)

## Context

The first display needs current weather from a single Open-Meteo endpoint.
ADR-056 proposes native fetch for the provider call. The pull-source runner now
owns subscriptions, timeouts, retries and the in-memory cache.

## Options considered

- Native fetch, Zod and the shared runner cover the existing provider boundary.
- A provider SDK would add a dependency for request fields and response handling
  that Teletron already supports through its existing stack.

## Decision

Use native fetch and Zod. Map the requested fields and WMO code to the scene
data contract, and leave scheduling, cancellation and retention with the runner.
Use Unix seconds for the provider observation time and emit it as UTC ISO 8601.

## Consequences

The hub owns the small field and icon mapping. Provider metadata stays at the
adapter boundary.
