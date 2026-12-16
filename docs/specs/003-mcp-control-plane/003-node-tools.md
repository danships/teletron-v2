# S3-PR3 — Pair and inspect displays

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 3
- Ticket type: Story

## Overview

Expose pairing and safe discovery through the existing node commands and registry. Both ingresses use the same domain handlers during deployment overlap.

## Tool Contracts

| Tool                  | Arguments             | Result                                                                                                                                                             |
| --------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `v1_nodes_list`       | `{limit?,afterName?}` | Page of `{nodeId,name,tokens:[{tokenId,revoked,grants}],displays:[{address,ready}]}`. Return the active grant plus at most the most recent revoked token per node. |
| `v1_node_create`      | `{name,grants}`       | `{nodeId,name,tokenId,token}`                                                                                                                                      |
| `v1_node_issue_token` | `{nodeId,grants}`     | Same as create. Existing active token is a conflict.                                                                                                               |
| `v1_node_revoke`      | `{nodeId,tokenId}`    | `{nodeId,tokenId,revoked:true,sessionClosed:boolean}`                                                                                                              |

## Implementation Steps

1. [ ] Test cross-ingress name collision, one active credential, grants, one-time return, revoked reconnect and live disconnect in MySQL. Interrupt issuance before commit and verify direct issue succeeds with zero active tokens. Lose a committed issue response, revoke its token and issue a replacement before recovery. Assert the replacement still authenticates after recovery stops. Inject unknown revoke commit and confirmed revoke followed by close failure, and assert distinct responses and audit outcomes.
2. [ ] Move pairing contracts out of IPC framing into `nodes/node-commands.ts` and a hub-local schema module. Preserve `NodeRepository.run` ownership. Pass actor explicitly, map errors into each transport and return token ID from the same commit.
3. [ ] Add `mcp/node-tools.ts` with bounded discovery from node grants and current registry readiness. Include granted but offline display addresses. Reuse `closeByTokenId` and preserve revocation if disconnect verification fails. Log actor and safe node/token IDs.
4. [ ] Exercise create, attach, revoke, failed old-token reconnect and issue with the MCP test client. Complete the [Codex CLI tool call](002-mcp-transport.md#codex-cli-acceptance) and run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP03

## Edge Cases & Error Handling

After a lost create/issue response, discover by name. Create if absent, or issue directly if the node has no active token. A concurrent issue conflicts in the writer queue. Revoke and reissue only when evidence ties the exact token ID to the interrupted request, such as a matching issuance audit entry the operator can unambiguously correlate. Target only that ID, even if discovery later changes. If correlation is unavailable or discovery shows a different active ID, stop for operator reconciliation and leave the active credential alone.

If revoke persistence is ambiguous, read back the exact token. If commit status remains unknown, return `outcome_unknown` and reconcile discovery before retry. A confirmed revoke with failed or unverified session close returns `revoked:true,sessionClosed:false`. Report these outcomes distinctly in audit. For a confirmed revoke, verify absence of the session or have the operator reconcile the registry or restart the hub. The token must fail reconnect even if the close failed.

## Security Considerations

Grants retain the existing protocol schema and manifest ceiling. Discovery returns no hash or token. Pairing results are secret-bearing and must use a trusted MCP client and a private out-of-band transfer to the node config.
