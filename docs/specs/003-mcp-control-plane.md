# Spec 003: MCP control plane

- Status: Proposed
- Roadmap slice: [3](../roadmap.md#3-mcp-control-plane)
- Related ADRs: [ADR-007](../adr/0007-pairing-by-creating-the-node-on-the-hub.md), [ADR-033](../adr/0033-one-mcp-token-per-agent-scoped-permissions-later.md), [ADR-034](../adr/0034-versioning-of-specs-scenes-and-rules-with-rollback.md), [ADR-062](../adr/0062-reuse-slice-1-delivery-for-scheduling.md), [ADR-071](../adr/0071-reuse-hub-commands-for-mcp.md)

## Goal

An authenticated agent can pair a web display and validate, stage, publish and recover its scenes and schedules through MCP. The wall continues using the same node protocol, local cache and scheduler after the local pairing, scene and schedule CLI/IPC stack is removed.

## Plan

[Architecture §11](../architecture.md#11-mcp-control-plane) defines the long-term control surface. The design baseline is [main at c8e1c14](https://github.com/danships/teletron-v2/tree/c8e1c14d8ee5a1c54d38f92d01cb082e203e2b94), including [Slice 2 PR #30](https://github.com/danships/teletron-v2/pull/30). The [wire draft](../proposals/001-wire-protocol-draft.md) concerns node transport. [Specs 001 and 002](README.md) govern that boundary.

- **Files and packages touched** — hub startup, MCP adapter and command services, credentials and SuperSave repositories, scene/schedule records, config, preview bootstrap, fixtures and operations. No node renderer or shared protocol changes.
- **New concepts** — a stable agent ID and revocable credential; a versioned tool contract; read-only validation and preview; explicit history restoration; a credential-only operator maintenance command.
- **Tables and documents** — add SuperSave `agents` for one current hash per agent. Extend embedded scene version records with optional actor provenance and optional rollback provenance. Extend schedule version records with optional rollback provenance and reuse the existing actor field. Preserve node IDs, grants, assignment revisions, schedule versions, candidate/active pointers and existing scene IDs. Existing records load without rewriting history or resetting data.
- **Protocol** — retain node 1.0/1.1 behavior. MCP uses a separate exact `/mcp` HTTP route. MCP protocol negotiation, tool contract version, document structure, immutable content version and wall delivery revision are distinct.
- **Dependencies and reuse** — propose the official TypeScript MCP SDK in the hub only. Reuse Zod, SuperSave, Node crypto, Spec 002 CEL and the live hub's existing domain commands. [ADR-071](../adr/0071-reuse-hub-commands-for-mcp.md) records the comparison.

### Control and security

Serve stateless Streamable HTTP behind Caddy TLS on the existing hub server, disabled by default until cutover. Clients supply an explicit agent bearer on every request. Give each trusted agent the full Slice 3 tool set. Keep agent token administration on the host. A node token cannot authenticate as an agent or vice versa. Log the authenticated actor, operation, safe IDs and outcome. Treat node pairing responses as secrets in MCP clients. Prohibit token, hash, spec body, expression, source value and raw exception logging.

Tool names start with `v1_`. Changes that break clients get a new tool namespace. Existing wire scene and schedule schemas describe v1 documents; validate against those exact schemas plus current domain checks. Use closed tool inputs, bounded transport and sanitized JSON-RPC or tool errors. Repeat checks on writes. A successful write acknowledges durable state, while the existing node delivery and resync paths reconcile the wall.

### Versioning, preview and recovery

Version actual spec changes and attribute them to the authenticated agent. Use `local-control` for interim IPC writes and report missing legacy scene authors as unknown. Reuse identical ordinary retries where the current logic already does so. Keep the newest 20 versions, all within 30 days and all referenced versions, including every scene pin in retained schedules. Rollback appends a copy of a retained version with a new ID, timestamp, actor and source ID. Scene rollback assigns it to a static display. Schedule rollback saves a candidate which must be explicitly enabled. Check expected target state in the same writer queue as persistence.

Preview is a structured, non-writing scene/layout or schedule/window plan. It reports target eligibility and constraints without changing the displayed scene, starting timers or fetching source data. CEL compile/type validation uses the existing bounded worker. Dynamic eligibility and done timing remain runtime-dependent. The tool and error contracts are in the [PR plans](003-mcp-control-plane/README.md).

### Cutover

Keep one writer and rehearse the replacement on a test hub before exposing it. Back up the database and record the software build, current revisions and active/candidate references. No bulk import, credential migration or Pi re-pairing is required. Move procedures and preview/test callers to their replacements before removing IPC. Disable exposure at Caddy or the hub flag if the agent path fails. Restore static display through `v1_schedule_disable` when needed. After first saving a `done` schedule, recover with a compatible build and preserve stored versions. Disabling a schedule leaves that variant in storage and cannot make an older binary compatible.

## PR Plan

Follow the [numbered implementation plans](003-mcp-control-plane/README.md). Write acceptance tests first and keep each implementation PR below 600 changed lines under the repo counter. Expand the corresponding ticket into the PR description and run targeted checks plus `pnpm check`.

## Acceptance Tests

- [ ] **AT-MCP01:** Agent issue, list, rotate and revoke survive restart, expose no stored secret and preserve one valid token per agent. Node and agent tokens cannot cross boundaries.
- [ ] **AT-MCP02:** An approved client initializes, discovers and calls tools over authenticated HTTPS. Invalid origin, credentials, method, media, version, framing and size fail safely without disturbing `/ws`.
- [ ] **AT-MCP03:** MCP creates, reissues and revokes node credentials with existing grants and live disconnect behavior. Redacted discovery supports recovery if an issuance response is lost.
- [ ] **AT-MCP04:** Scene preview is read-only and writes preserve target, frame and provider validation, immutable IDs, attribution and monotonic display revision. History and rollback respect pins and stale-state guards.
- [ ] **AT-MCP05:** Schedule preview validates config, CEL and pins read-only. Save stays pending, enable checks the intended candidate, disable restores the explicit static pin and rollback stages an attributed copy.
- [ ] **AT-MCP06:** An upgraded hub loads pre-Slice-3 data without migration or re-pairing. The existing renderer, lazy sources, offline cache, schedule fallback, fixed/CEL/done behavior and reconnect remain covered end to end.
- [ ] **AT-MCP07:** All eight legacy commands have operational replacements, preview still starts, and the final build and deployment have no temporary pairing, scene or schedule CLI/IPC dependency. The cutover drill preserves data and exercises transport shutdown and compatible recovery.

## Non-goals

Source and module authoring beyond current scene composition, rules/events/overlays, assets and pixels, actions and bridges, routing, assistant/pet, conditional schedules and new node capabilities remain in later slices. No OAuth, scoped agent permissions, general REST mirror, UI, generic spec engine, remote credential admin, production writes from preview or arbitrary code. Human-confirmation actions remain human-only under ADR-032.

## Shortcuts

- **One trusted agent role** — ADR-033 defers per-tool permissions. Review when agents need different access.
- **Stateless JSON and structured preview** — keep the node renderer out of MCP. Revisit streaming or rendered preview when a later slice needs it.
- **Host-only credential maintenance** — agent credential changes require a brief hub maintenance window. Revisit if operational need justifies live administration.

## Open decisions and evidence

| Owner               | Decision or evidence                                                                                                                                                                                                                                                                           | Needed before          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Dan                 | Approve the proposed owner-only maintenance window and exclusive service lock, and name the first agent client and intended network exposure. Verify the client can send a static bearer to a remote Streamable HTTP endpoint. The token model follows ADR-033 and uses preconfigured clients. | S3-PR1 and S3-PR2      |
| Dan                 | Approve structured preview and append-only rollback semantics, including explicit schedule activation and current-state guards. Existing persisted candidate and active pointers support this split.                                                                                           | S3-PR4 through S3-PR7  |
| Development and Dan | Record the still-unverified physical Slice 2 Pi/Caddy sign-off with a test hub and non-production credentials. PR #30 fixture evidence remains valid. Repeat the MCP-driven wall drill at cutover.                                                                                             | Physical wall sign-off |
