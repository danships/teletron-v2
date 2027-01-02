# ADR-083: Reuse validation and a pure resolver for rule targeting

- Status: Proposed
- Date: 2027-01-02
- Deciders: Dan
- Source: [Spec 004](../specs/004-events-and-overlays.md)

## Context

Runtime dispatch and preview need identical rule and display eligibility decisions.

## Options considered

- Reuse Zod and capability address validation, and build a small pure resolver over current policy and readiness.
- Introduce a rules engine or duplicate targeting in preview and dispatch, adding dependencies or allowing inconsistent decisions.

## Decision

Reuse existing validation and build a shared pure resolver. No new dependency is needed.

## Consequences

Callers supply current policy and session readiness. Delivery and persistence remain later slice work.
