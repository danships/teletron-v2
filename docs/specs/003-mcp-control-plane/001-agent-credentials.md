# S3-PR1 — Provision agent credentials

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 1
- Ticket type: Story

## Overview

Provision one durable credential per stable agent identity before opening MCP. The owner operates issuance, rotation and revocation during a maintenance window.

## Data Model

| `agents` field                          | Type                   | Notes                                                     |
| --------------------------------------- | ---------------------- | --------------------------------------------------------- |
| `id`                                    | SuperSave storage ID   | Internal                                                  |
| `agent_id`, `name`                      | UUID, node-name syntax | Stable public actor ID and unique label. No foreign keys. |
| `token_id`, `token_hash`                | UUID, SHA-256 hex      | Current credential metadata and digest                    |
| `created_at`, `issued_at`, `revoked_at` | ISO UTC                | Revocation timestamp is nullable                          |

Add `db/schema/agent.ts` (protected) and register the entity through SuperSave. No backfill. Keep revoked agent names reserved. Filter by name and token hash using the repository API. Single-host serialization enforces uniqueness without raw SQL.

## Implementation Steps

1. [ ] Add MySQL persistence tests and a deploy-level lock test. Introduce `agents/agent-record.ts` and `agents/agent-repository.ts`. Issue with Node crypto using `ta1_` plus 32 random bytes encoded as base64url. Store only its SHA-256 digest. Reject malformed, unknown, ambiguous and revoked credentials.
2. [ ] Add `agent-admin` with `issue NAME`, `rotate NAME`, `revoke NAME` and `list`. Rotate atomically replaces the digest, renews token ID and clears revocation. Repeated revoke is a no-op. List returns only identity and lifecycle metadata. Print plaintext once to an interactive protected terminal only, after reading back the committed row.
3. [ ] Provide Linux VPS service and maintenance wrappers sharing one fixed, owner-only lock inode using util-linux `flock --exclusive --nonblock --no-fork` around both entry points. Both wrappers acquire the lock before DB open. Document installing the wrappers and private lock directory with the hub user and retaining the inode across stopped/restarted processes. Stop and verify the service before first migrating its launcher or running maintenance. Disallow unwrapped prod start in deployment docs. Local fixtures use isolated databases.
4. [ ] Verify issue, rotation, revocation and lost-response recovery using disposable MySQL and competing wrapper invocations. Across restart, only the replacement authenticates after rotation and every credential for that agent fails after revocation. Run `pnpm check`.

## Acceptance Tests Covered

- AT-MCP01

## Edge Cases & Error Handling

On ambiguous persistence, read by agent name and token ID. Release plaintext only after positive confirmation. If the owner misses the result, look up status and rotate. Failure to acquire the lock leaves the DB untouched. Plan a short outage for revocation, with the wall running on its cache. During emergency containment close Caddy access or stop the hub before maintenance.

## Security Considerations

Restrict DB credentials and lock to the service owner. Use no bearer in argv or logs. Record only agent ID, token ID, operator operation and outcome. Verify token domain isolation in S3-PR2.
