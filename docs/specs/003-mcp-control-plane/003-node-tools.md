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

1. [ ] Write cross-ingress MySQL tests for name collision, one active credential, grant enforcement, one-time return, revoked reconnect and live disconnect.
2. [ ] Move pairing contracts out of IPC framing into `nodes/node-commands.ts` and a hub-local schema module. Preserve `NodeRepository.run` ownership. Pass actor explicitly, map errors into each transport and return token ID from the same commit.
3. [ ] Add `mcp/node-tools.ts` with bounded discovery from node grants and current registry readiness. Include granted but offline display addresses. Reuse `closeByTokenId` and preserve revocation if disconnect verification fails. Log actor and safe node/token IDs.
4. [ ] Exercise create, attach, revoke, failed old-token reconnect and issue using the MCP test client. Run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP03

## Edge Cases & Error Handling

If issuance response is lost, find the node by name and active token ID, revoke that token and issue a new one. On unconfirmed disconnect, reconcile the local registry or restart the hub while leaving the stored credential revoked.

## Security Considerations

Grants retain the existing protocol schema and manifest ceiling. Discovery returns no hash or token. Pairing results are secret-bearing and must use a trusted MCP client and a private out-of-band transfer to the node config.
