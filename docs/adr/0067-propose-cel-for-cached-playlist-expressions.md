# ADR-067: Use CEL for cached playlist expressions

- Status: Accepted
- Date: 2026-12-13
- Deciders: Dan and Development
- Approval: Dan approved the exact contract on Orca item 55, event `e995`, at [draft head `32a61635`](https://github.com/danships/teletron-v2/commit/32a61635fe56114e32543d50ff6700f7f47a3bfa).
- Source: [Spec 002](../specs/002-scheduling.md), [ADR-026](0026-one-expression-language.md), [ADR-062](0062-reuse-slice-1-delivery-for-scheduling.md)

## Context

The hub needs cached-data predicates and bounded durations for S2-PR6.
Expression authors need a predictable type and function surface. The hub needs
to bound parsing and evaluation while the existing source runner owns provider I/O.

## Options considered

| Option                              | Evidence and trade-off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CEL via `@bufbuild/cel@0.6.2`       | CEL is designed for embedded evaluation and supports parse-once, evaluate-many. CEL-ES exposes the parsed AST and a reusable execution plan. The implementation is beta and has no documented host cost-budget option in the inspected API. Use a scalar AST allowlist, fixed work limits, and a worker deadline. The production lock resolves four packages. [CEL overview](https://cel.dev/overview/cel-overview), [CEL-ES](https://github.com/bufbuild/cel-es), [versioned registry manifest](https://registry.npmjs.org/@bufbuild%2fcel/0.6.2)                                                           |
| JSONata `2.3.3`                     | MIT, with zero runtime dependencies. Useful for future transforms and has stack, elapsed-time and sequence guardrails. Upstream documents gaps around regex processing and host callbacks, and several recent releases contain security fixes. The 2.3.3 fix was published 2026-12-10 14:35:43 UTC and is inside the 72-hour minimum release age at evidence collection. Earlier 2.3.x releases miss one or more recent fixes. [Guardrails](https://docs.jsonata.org/guardrails), [2.3.3 release](https://github.com/jsonata-js/jsonata/releases/tag/v2.3.3), [registry](https://registry.npmjs.org/jsonata) |
| jsep `1.6.0` plus a hub interpreter | MIT JavaScript expression parser, with zero runtime dependencies and a declared Node floor of 20.16. An allowlisted AST walk could bound the interpreter. Teletron would own numeric types, evaluation semantics, runtime errors and maintenance of the language surface. [jsep project](https://github.com/EricSmekens/jsep), [versioned registry manifest](https://registry.npmjs.org/jsep/1.6.0)                                                                                                                                                                                                          |

## Decision

Use exactly `@bufbuild/cel@0.6.2` in the hub, with the three scalar cache
variables and limits in the [decision record](../blockers/s2-pr6-expression-decision.md).
Reuse the library parser and evaluator and restrict the accepted syntax before
planning. The bound is the approved scalar subset and Teletron's budgets.
The [disposable fixture](../blockers/s2-pr6-cel-fixture.mjs) exercises that subset
on Node 24.

## Consequences

The hub owns input freshness, AST admission, output checks and expiry of worker
results. Keep the approved syntax and the exact resolver lock covered by
fixtures when the dependency is upgraded. Any future transforms must revisit
the permitted CEL capabilities under ADR-026.
