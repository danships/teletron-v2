# S3-PR10 — Remove temporary control ingress

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 10
- Ticket type: Task

## Overview

Finish the cutover after the inventory and test-hub rehearsal pass. Remove the local pairing, scene and schedule runtime surfaces and preserve the domain behavior.

## Implementation Steps

1. [ ] Add a startup/packaging verification without `HUB_CONTROL_SOCKET`: MCP enabled and disabled modes, no socket or legacy executable, and unaffected WSS. Verify a fresh build artifact to rule out stale `dist` files.
2. [ ] Remove `node-cli.ts`, `scene-cli.ts`, `schedule-cli.ts`, remaining IPC framing, client, server and socket config under `apps/hub/src`, related scripts in the hub package, and the env variable. Remove IPC-only tests after equivalent behavior assertions move. Delete only the IPC-specific filesystem/framing assertions. Retain validation, uncertain-write recovery and delivery tests.
3. [ ] Update `docs/operations/first-display.md`, `.env.example` and deployment/preview instructions with exact config, operator commands, tool walkthrough and outage recovery. Remove stale socket setup and obsolete artifacts with a fresh deployment. Keep historical spec/ADR references. Maintain the documented exclude-from-public-upstream policy.
4. [ ] Deploy with verified backup and one writer, run through the inventory against the test hub on the removal build, and confirm `/ws`, wall cache, restart/replay, schedule state and unsupported legacy ingress. Disable MCP at Caddy and demonstrate the node route still works, then restore it. Run `pnpm check`, MySQL acceptance and preview smoke. Record Slice 3 implementation and acceptance status in the roadmap as it starts and finishes.

## Acceptance Tests Covered

- AT-MCP07

## Edge Cases & Error Handling

Remove only the obsolete socket path in the owned runtime directory after the old process stops. Reconnect uses persisted assignments and credentials. If MCP fails, close its route, keep `/ws` serving, deploy a forward-compatible hub and recover with the saved static pin or a retained schedule revision. Preserve saved completion and provenance metadata. Database restore is incident recovery with owner approval because it can discard newer writes.

## Security Considerations

Verify there is a single authenticated remote mutation ingress. Keep credential-only maintenance local and exclusive. Prohibit remote bypass commands, second writers and direct database edits.
