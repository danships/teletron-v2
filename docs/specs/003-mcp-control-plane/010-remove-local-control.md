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
4. [ ] On the IPC-free test build, verify the inventory, wall cache, restart/replay and absent legacy ingress. Complete the authenticated containment-to-static rehearsal below. Run `pnpm check`, MySQL acceptance and preview smoke. Record Slice 3 implementation and acceptance status in the roadmap as it starts and finishes.

## Containment and static recovery

The host operator owns containment and restoration. Block `/mcp` at Caddy or disable it at the hub. If the handler needs repair, deploy a verified forward build that serves MCP and reads and preserves completion variants and scene/schedule provenance. Record its SHA and compatibility evidence from the [cutover plan](009-migrate-wall-tests.md). Restore the hub flag and exact Caddy route as needed. Verify authenticated MCP before attempting static recovery. If MCP remains unavailable, keep containment and repair forward.

Rehearse the full sequence with a non-production bearer on an IPC-free test hub holding an active completion schedule and a known static pin. Contain MCP and verify rejected tool access with healthy WSS. Restore MCP and prove authenticated `v1_display_status` through Caddy. Use the observed active version and saved pin in `v1_schedule_disable`. Confirm the active pointer clears, the wall shows the pin through reconnect and retained completion/provenance survives. Save sanitized route, build, pointer and wall evidence. Physical Pi/Caddy sign-off is tracked separately.

## Acceptance Tests Covered

- AT-MCP07

## Edge Cases & Error Handling

Remove only the obsolete socket path in the owned runtime directory after the old process stops. Reconnect uses persisted assignments and credentials. Database restore is incident recovery with owner approval because it can discard newer writes.

## Security Considerations

Verify there is a single authenticated remote mutation ingress. Keep credential-only maintenance local and exclusive. Prohibit remote bypass commands, second writers and direct database edits.
