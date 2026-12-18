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

S3-PR3 reuses the live hub's queued node commands from IPC and MCP. Keeping
pairing and revocation in those commands gives both ingresses the same
identity, grant and persistence rules. A separate MCP pairing implementation
would duplicate the active-token check and exact-token recovery. The MCP
adapter owns argument validation and the discovery projection. Discovery
pages the validated node records in memory and checks readiness against the
live registry. A database-side discovery query is deferred.

- The transport adapter authenticates, bounds requests and maps errors while domain commands retain the single-writer invariants.
- Start with Codex CLI over public Caddy HTTPS using a preconfigured per-agent bearer. The MCP [OAuth flow](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) is deferred under ADR-033. The [transport plan](../specs/003-mcp-control-plane/002-mcp-transport.md#codex-cli-acceptance) defines pending runtime evidence.
- Stateless JSON avoids stream and session lifetime management. Review the decision when subscriptions, long-running work or delegated authorization have a concrete consumer.

## S3-PR2 package review

SDK 1.32.2 supports protocol revision 2025-11-25 and the hub's Zod 4.
Use its web-standard transport with a pre-parsed message so the hub owns
request admission, UTF-8 validation and the body deadline. The SDK owns the
MCP lifecycle and JSON-RPC response semantics. A scoped override selects
`cross-spawn` 7.1.1 for the SDK. It clears the production audit's Windows
process spawning advisories and passes the existing release-age gate.
