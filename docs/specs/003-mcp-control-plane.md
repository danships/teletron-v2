# Spec 003: MCP control plane

- Status: Approved
- Roadmap slice: [3](../roadmap.md#3-mcp-control-plane)
- Related ADRs: [ADR-007](../adr/0007-pairing-by-creating-the-node-on-the-hub.md), [ADR-033](../adr/0033-one-mcp-token-per-agent-scoped-permissions-later.md), [ADR-034](../adr/0034-versioning-of-specs-scenes-and-rules-with-rollback.md), [ADR-062](../adr/0062-reuse-slice-1-delivery-for-scheduling.md), [ADR-071](../adr/0071-reuse-hub-commands-for-mcp.md)
- Implementation authorization: Dan's Teletron room message `7cab0c85-3861-4034-affe-f66b5335f10e`, coordinated in Orca item 67. Design decisions are in item 66.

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

Dan's decisions are recorded in Orca item 66, event `e1229`. Codex is the first client, with Codex CLI as the acceptance client. Serve stateless Streamable HTTP on public Caddy HTTPS at exact `/mcp`, disabled by default until cutover. Each trusted agent preconfigures its own bearer and sends it on every request. Each has the full Slice 3 tool set. Administer agent credentials only on the host during a brief hub outage, with one exclusive lock shared by the hub and maintenance command. A node token cannot authenticate as an agent or vice versa. Log the authenticated actor, operation, safe IDs and outcome. Treat node pairing responses as secrets in MCP clients. Prohibit token, hash, spec body, expression, source value and raw exception logging.

Tool names start with `v1_`. Changes that break clients get a new tool namespace. Existing wire scene and schedule schemas describe v1 documents; validate against those exact schemas plus current domain checks. Use closed tool inputs, bounded transport and sanitized JSON-RPC or tool errors. Repeat checks on writes. A successful write acknowledges durable state, while the existing node delivery and resync paths reconcile the wall.

### Versioning, preview and recovery

Version actual spec changes and attribute them to the authenticated agent. Use `local-control` for interim IPC writes and report missing legacy scene authors as unknown. Reuse identical ordinary retries where the current logic already does so. Keep the newest 20 versions, all within 30 days and all referenced versions, including every scene pin in retained schedules. Rollback appends a copy of a retained version with a new ID, timestamp, actor and source ID. Scene rollback assigns it to a static display. Schedule rollback saves a candidate which must be explicitly enabled. Check expected target state in the same writer queue as persistence.

Dan approved read-only structured preview and append-only rollback with explicit enable after schedule restore in the same event. Preview reports scene/layout or schedule/window eligibility and constraints without changing the display, starting timers or fetching source data. CEL compile/type validation uses the existing bounded worker. Dynamic eligibility and done timing remain runtime-dependent. The tool and error contracts are in the [PR plans](003-mcp-control-plane/README.md).

### Cutover

Keep one writer and rehearse the replacement on a test hub before exposing it. Back up the database and record the software build, current revisions and active/candidate references. No bulk import, credential migration or Pi re-pairing is required. Move procedures and preview/test callers before removing IPC. If the agent path fails, the host operator contains MCP, restores and verifies authenticated MCP on a compatible build, then can recover the saved static pin with `v1_schedule_disable`. Require an end-to-end rehearsal on the IPC-free build. After first saving a `done` schedule, recover forward with a build proven to read and preserve stored completion and provenance records. Normal retention still applies.

## PR Plan

Follow the [numbered implementation plans](003-mcp-control-plane/README.md). Write acceptance tests first and keep each implementation PR below 600 changed lines under the repo counter. Expand the corresponding ticket into the PR description and run targeted checks plus `pnpm check`.

## Acceptance Tests

- [ ] **AT-MCP01:** Agent issue, list, rotate and revoke survive restart and expose no stored secret. At most one token per agent is valid, and zero are valid after revocation. Node and agent tokens cannot cross boundaries.
- [ ] **AT-MCP02:** Codex CLI initializes, discovers and calls tools over the authenticated public Caddy HTTPS route with a test bearer. Invalid origin, credentials, method, media, version, framing and size fail safely without disturbing `/ws`, including IPv4 and IPv6 loopback upgrades.
- [ ] **AT-MCP03:** MCP creates, reissues and revokes node credentials with existing grants and live disconnect behavior. Interrupted issuance recovery handles zero active credentials and preserves any unrelated replacement. Report unknown revocation commit separately from confirmed revocation with failed session close.
- [ ] **AT-MCP04:** Scene preview is read-only and writes preserve target, frame and provider validation, immutable IDs, attribution and monotonic display revision. Competing static applies conflict on stale revision. Name lookup includes retained unassigned scenes. An already committed rollback reconciles against the current assignment without creating another version.
- [ ] **AT-MCP05:** Schedule preview validates config, CEL and pins read-only. Guard pending saves in the writer queue against the expected candidate ID or explicit absence. A lost-response retry returns the committed candidate without another append, or conflicts if another save replaced it. Reconcile with PR6 display status and apply. Enable checks the intended candidate, disable restores the explicit static pin and rollback stages an attributed copy.
- [ ] **AT-MCP06:** An upgraded hub loads pre-Slice-3 data without migration or re-pairing. The existing renderer, lazy sources, offline cache, schedule fallback, fixed/CEL/done behavior and reconnect remain covered end to end.
- [ ] **AT-MCP07:** All eight legacy commands have operational replacements, preview still starts, and the final build and deployment have no temporary pairing, scene or schedule CLI/IPC dependency. One end-to-end rehearsal on the IPC-free build contains MCP, restores authenticated access on a verified compatible build and uses it to return the wall to its saved static pin.

## Non-goals

Source and module authoring beyond current scene composition, rules/events/overlays, assets and pixels, actions and bridges, routing, assistant/pet, conditional schedules and new node capabilities remain in later slices. No OAuth, scoped agent permissions, general REST mirror, UI, generic spec engine, remote credential admin, production writes from preview or arbitrary code. Human-confirmation actions remain human-only under ADR-032.

## Shortcuts

- **One trusted agent role** — ADR-033 defers per-tool permissions. Review when agents need different access.
- **Stateless JSON and structured preview** — keep the node renderer out of MCP. Revisit streaming or rendered preview when a later slice needs it.
- **Host-only credential maintenance** — agent credential changes require a brief hub maintenance window. Revisit if operational need justifies live administration.

## Pending acceptance evidence

| Owner               | Evidence                                                                                                                                              | Needed before          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Development         | Record the pending [Codex CLI transport run](003-mcp-control-plane/002-mcp-transport.md#codex-cli-acceptance) and its follow-up tool call.            | Transport and tools    |
| Development and Dan | Record the still-unverified physical Slice 2 Pi/Caddy sign-off with a test hub and non-production credentials. PR #30 supplies fixture evidence only. | Physical wall sign-off |
