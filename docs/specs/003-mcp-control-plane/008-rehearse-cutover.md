# S3-PR8 — Migrate preview bootstrap

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 8
- Ticket type: Task

## Overview

Remove the preview application's dependency on the socket without exposing privileged tools on the public preview. Prepare the real deployment separately.

## Implementation Steps

1. [ ] Extend preview lifecycle tests and smoke to pair and show the clock with IPC and MCP both off. Assert the public preview and loopback server reject `/mcp`, and preview startup cannot select MySQL.
2. [ ] Extract the existing hub startup composition from `index.ts` into importable `start-hub.ts`. Have `scripts/preview/start.mjs` call it in-process with explicit fixture-only SQLite options and IPC/MCP disabled. Seed via the shared node and scene domain functions on the same live hub context. Reuse its session registry and graceful shutdown. Retain the renderer and read-only public preview routes.
3. [ ] Dispose of the isolated SQLite file and node cache under the preview lifecycle. Give prod startup no preview seed mechanism beyond the existing separate preview entry point. Run build, lifecycle tests, Docker smoke and `pnpm check`.

## Acceptance Tests Covered

- AT-MCP07 (preview replacement)

## Edge Cases & Error Handling

If the seed write or node start fails, close both services and fail the preview. Keep the prior preview image available for preview-only recovery.

## Security Considerations

Keep fixture DB and node token in an isolated runtime and avoid inheriting production configuration. The public renderer exposes neither the agent endpoint nor credential records.
