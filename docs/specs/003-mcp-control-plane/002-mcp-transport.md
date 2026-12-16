# S3-PR2 — Serve authenticated MCP

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 2
- Ticket type: Story

## Overview

Add an opt-in MCP transport to the existing hub HTTP listener. Prove the client can use the token scheme before adding write tools.

## Tech Stack

- `@modelcontextprotocol/sdk` v1.x in `@teletron/hub` for standards handling. Review a patched Zod-compatible exact release with the repo's age gate, lock diff and production audit before pinning. [ADR-071](../../adr/0071-reuse-hub-commands-for-mcp.md)

## API

- `POST /mcp` accepts a single UTF-8 JSON-RPC message, `Content-Type: application/json` and MCP's Accept headers. Require the selected client to negotiate 2025-11-25. Preserve SDK compatibility with its supported Streamable HTTP revisions, including the specification's 2025-03-26 default for a missing subsequent version header. Return JSON for requests and empty 202 for accepted notifications. Authenticated GET/DELETE return 405. No MCP session ID or legacy SSE endpoint.
- Return 404 while disabled or for other HTTP paths, 403 for supplied Origin, 401 with a Bearer challenge for invalid credentials, 413 for oversized body, 415 for unsupported content and 503 for admission saturation. Follow SDK error semantics for malformed JSON-RPC, protocol version and Accept. Reject query strings, ambiguous auth headers and batched messages.

## Implementation Steps

1. [ ] Add transport acceptance tests using the SDK client with explicit bearer headers plus raw malformed HTTP tests. Cover `initialize`, initialized notification, `ping` and empty `tools/list`. Include existing `/ws` round-trip while enabled and disabled.
2. [ ] Add `config/mcp.ts` and `mcp/http-handler.ts`. Wire the existing HTTP listener through `index.ts` and `sessions/websocket-server.ts`. `HUB_MCP_ENABLED=true` opts in and binds the shared listener to IPv4 loopback. Keep `/ws` upgrade behavior. Require an exact `HUB_MCP_HOST` authority on MCP requests and verify it against the Host header. Configure the Caddy HTTPS site to preserve that authority on exact `/mcp` and retain `/ws`. Keep the upstream port private and ignore forwarded identity headers.
3. [ ] Authenticate before reading the body. Project only the stable agent ID into a per-request SDK handler. Reject browser Origins in v1. Use a 1 MiB streamed body cap, 10 s body deadline and 16 concurrent MCP requests including auth. Destroy/drain rejected bodies without starting tools. Shut off admission, close incomplete requests, drain accepted domain operations, then close listeners and DB.
4. [ ] Verify the named client over Caddy HTTPS with a fixture token, direct public upstream failure and no change to WSS. Document the client config and run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP01
- AT-MCP02

## Edge Cases & Error Handling

Never replay a tool call on transport errors. If HTTPS exposure fails, turn off the Caddy route or hub flag while the wall continues through its own route. Per-request authentication uses persisted status, and a DB read failure fails closed.

## Security Considerations

Require a single agent bearer on every method. Use `Cache-Control: no-store`. Disable request body and authorization logging, including in Caddy and SDK error hooks. Keep response and error size bounded.
