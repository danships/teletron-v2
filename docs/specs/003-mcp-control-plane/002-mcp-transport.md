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

1. [ ] Cover `initialize`, initialized notification, `ping` and empty `tools/list` with the SDK client and test malformed HTTP separately. Round-trip node upgrades on IPv4 and IPv6 loopback with MCP enabled and disabled, plus public WSS through Caddy.
2. [ ] Wire `config/mcp.ts` and `mcp/http-handler.ts` through hub startup and the WebSocket server. With `HUB_MCP_ENABLED=true`, bind the shared listener to `127.0.0.1` and a `/ws` listener on `::1` at the same port with one registry. Close both on bind failure. Preserve MCP-off startup and the existing node protocol. Caddy proxies exact `/mcp` and `/ws` to IPv4 loopback, preserving the public Host. Require exact `HUB_MCP_HOST` for MCP and ignore forwarded identity headers.
3. [ ] Authenticate before reading the body. Project only the stable agent ID into a per-request SDK handler. Reject browser Origins in v1. Use a 1 MiB streamed body cap, 10 s body deadline and 16 concurrent MCP requests including auth. Destroy/drain rejected bodies without starting tools. Shut off admission, close incomplete requests, drain accepted domain operations, then close listeners and DB.
4. [ ] Run Codex CLI acceptance below, verify the upstream is unreachable remotely over both IP families and run `pnpm check`.

## Codex CLI acceptance

The [OpenAI Codex CLI MCP docs](https://learn.chatgpt.com/docs/extend/mcp?surface=cli#streamable-http-servers) document `url` and `bearer_token_env_var` for Streamable HTTP in `config.toml`. Configure `[mcp_servers.teletron]` with `url = "https://<test-caddy-host>/mcp"` and `bearer_token_env_var = "TELETRON_MCP_TOKEN"`. Supply a non-production bearer in the local CLI process environment.

Runtime acceptance is pending. From off-host against isolated Caddy and disposable data, record Codex CLI version, hub SHA, exact route and sanitized config. Verify TLS, initialize at 2025-11-25 and discovery (empty in S3-PR2), and reject missing and revoked bearers. When S3-PR3 adds tools, repeat discovery and invoke `v1_nodes_list` from Codex CLI. Retain sanitized protocol, tool and status evidence with no credentials, headers, raw traces or production data. SDK-client results and OpenAI documentation cannot establish this run.

## Acceptance Tests Covered

- AT-MCP01
- AT-MCP02

## Edge Cases & Error Handling

Never replay a tool call on transport errors. If HTTPS exposure fails, turn off the Caddy route or hub flag while the wall continues through its own route. Per-request authentication uses persisted status, and a DB read failure fails closed.

## Security Considerations

Require a single agent bearer on every method. Use `Cache-Control: no-store`. Disable request body and authorization logging, including in Caddy and SDK error hooks. Keep response and error size bounded.
