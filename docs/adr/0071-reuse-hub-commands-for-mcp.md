# ADR-071: Reuse hub commands for MCP

- Status: Proposed
- Date: 2026-12-16
- Deciders: Dan

## Context

Slice 3 replaces same-user CLI/IPC with remote, attributable control. Existing scene, schedule, pairing and session code already owns validation, persistence and delivery. The wall and preview must survive the transition.

## Options considered

- Official TypeScript MCP SDK behind native hub HTTP routing. Reuses lifecycle, transport and tool discovery with one hub-owned adapter. Adds a dependency and requires an explicit client and supply-chain gate.
- Implement Streamable HTTP and JSON-RPC directly. Avoids a dependency but duplicates protocol negotiation, framing and tool result behavior.
- Add an HTTP framework, agent platform or separate service. Adds integration and ownership boundaries without a second concrete consumer.
- Keep the socket behind an MCP proxy. Preserves an extra privileged ingress and couples domain operations to temporary IPC framing.

## Decision

Propose the official [TypeScript SDK v1.x](https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x) with [2025-11-25 Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), no server session IDs and JSON results. Use the existing HTTP server, Zod schemas, SuperSave, Node crypto, command queue and domain behavior. Keep the agent credential model and tool contracts hub-owned. Pin an eligible patched 1.x release only after client compatibility, dependency audit and lockfile review. Bring any SDK major or transport change back for design review.

## Consequences

- The transport adapter authenticates, bounds requests and maps errors while domain commands retain the single-writer invariants.
- Preconfigured bearer-capable clients are required. The MCP [OAuth flow](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) is deferred under the ADR-033 token model.
- Stateless JSON avoids stream and session lifetime management. Review the decision when subscriptions, long-running work or delegated authorization have a concrete consumer.
