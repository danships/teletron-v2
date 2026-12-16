# S3-PR9 — Rehearse the MCP wall cutover

- Parent spec: [Spec 003](../003-mcp-control-plane.md)
- Slice PR: 9
- Ticket type: Task

## Overview

Exercise data compatibility and the replacement on a test hub before deleting IPC. Retain prior acceptance assertions across the change in ingress.

## Implementation Steps

1. [ ] Retarget the MySQL control and schedule integration suites to the SDK client or shared domain calls for repository assertions. Port CLI file validation to equivalent malformed tool-input coverage. Keep the disabled endpoint, boundary and auth checks in the transport tests. Replace weather CLI test in `sources/weather-display.test.ts` with a scene tool boundary assertion.
2. [ ] Replace socket setup in `integration/wall.fixture.ts` and CLI invocations in `integration/scheduled-wall.test.ts` with a real MCP client and ephemeral test agent, scoped to a disposable database. Preserve existing scheduled wall, static first-display, cache, source and replay assertions. Seed pre-Slice-3 DB records with existing refs, grants, revision and done duration; restart on the new hub and compare state.
3. [ ] Verify replacement coverage and run MySQL acceptance, 1.0/1.1 negotiation, preview smoke and `pnpm check`. If test migration approaches the size limit, land the wall helper and its callers as a preceding focused PR with the same acceptance requirements.
4. [ ] Rehearse on isolated Caddy with test credentials and a verified restorable backup. Record config and the tested build SHA. Prove that build can load and preserve completion variants and scene/schedule provenance across restart and writes. Run the inventory via TLS, reconnect without re-pairing, and recover static mode and lost credentials. Record wall evidence separately from CI.

## Acceptance Tests Covered

- AT-MCP06
- AT-MCP07 (cutover rehearsal)

## Edge Cases & Error Handling

Physical Pi/Caddy sign-off from Slice 2 is pending. A fixture result cannot close it. Keep legacy deployment available during rehearsal. New provenance fields are compatible in the forward direction. A binary fallback must already read all stored variants and fields. After the first done save, use a compatible forward fix.

## Security Considerations

Use test credentials, dump access limited to operators, a private upstream listener and the approved test client. Include only safe metadata in the run log.
