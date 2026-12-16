# Slice 3 PR instructions

These tickets expand [Spec 003](../003-mcp-control-plane.md). Approval of the parent covers the protected hub schema change in S3-PR1 and the planned work below. Resolve the named design decisions before implementation. Copy the relevant ticket into the PR description, write acceptance tests first, and run targeted verification and `pnpm check` at each step. S3-PR10 starts only after all replacement tooling and tests pass.

| PR  | Plan                                                            | Depends on    | Acceptance tests   |
| --- | --------------------------------------------------------------- | ------------- | ------------------ |
| 1   | [Provision agent credentials](001-agent-credentials.md)         | Spec approval | AT-MCP01           |
| 2   | [Serve authenticated MCP](002-mcp-transport.md)                 | 1             | AT-MCP02           |
| 3   | [Pair and inspect displays](003-node-tools.md)                  | 2             | AT-MCP03           |
| 4   | [Preview and author scenes](004-scene-authoring.md)             | 3             | AT-MCP04           |
| 5   | [Restore scene history](005-scene-history.md)                   | 4             | AT-MCP04           |
| 6   | [Preview and manage schedules](006-schedule-tools.md)           | 5             | AT-MCP05           |
| 7   | [Restore schedule history](007-schedule-history.md)             | 6             | AT-MCP05           |
| 8   | [Migrate preview bootstrap](008-rehearse-cutover.md)            | 7             | AT-MCP07           |
| 9   | [Rehearse the MCP wall cutover](009-migrate-wall-tests.md)      | 8             | AT-MCP06, AT-MCP07 |
| 10  | [Remove temporary control ingress](010-remove-local-control.md) | 9             | AT-MCP07           |

## Tool conventions

All names in the tickets are the literal v1 names. Inputs are closed JSON objects and the hub uses the existing node, capability, scene, pin and schedule Zod schemas. Tools return an MCP structured result and text fallback carrying the same JSON. Domain failures set `isError` and return `{code, message}` with optional sanitized field paths. Use `invalid_spec`, `unavailable`, `conflict`, `unsupported`, `busy`, `outcome_unknown` and `internal`. Use fixed messages and curated field paths. A wrong target or missing retained version is unavailable. A write with uncertain commit or lost response requires status/history reconciliation before retry. Serialize mutations with the existing live hub queue.

History lists newest first with `limit` default 20 and range 1–50, and optional `beforeVersionId` exclusive cursor. Return `{items,nextBeforeVersionId?}`. A missing/pruned cursor returns unavailable and the client restarts at the first page. Explicit get tools return one validated document at a time. Discovery uses a limit of 1–50, default 20, and exclusive `afterName` in ascending node-name order, returning `{items,nextAfterName?}`. Discovery and history use projected DTOs without returning repository rows.

## Legacy inventory

| Entry point                   | Command                               | Replacement                                                                                |
| ----------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------ |
| `node-cli`                    | `create NAME GRANTS_JSON`             | `v1_node_create`                                                                           |
| `node-cli`                    | `issue-token NODE_ID GRANTS_JSON`     | `v1_node_issue_token`                                                                      |
| `node-cli`                    | `revoke NODE_ID TOKEN_ID`             | `v1_node_revoke`                                                                           |
| `scene-cli`                   | `NAME NODE_ID INSTANCE FILE`          | `v1_scene_apply`, pass parsed scene object                                                 |
| `scene-cli`                   | `--stage NAME NODE_ID INSTANCE FILE`  | `v1_scene_stage`, pass parsed scene object                                                 |
| `schedule-cli`                | `FILE`                                | `v1_schedule_apply`, pass UTF-8 JSON text                                                  |
| `schedule-cli`                | `enable ADDRESS`                      | `v1_schedule_enable`, pass saved candidate ID                                              |
| `schedule-cli`                | `disable ADDRESS SCENE_ID VERSION_ID` | `v1_schedule_disable`, pass explicit static pin and expected active ID from display status |
| Preview seed                  | IPC create and apply                  | Private in-process fixture on isolated SQLite                                              |
| Operator credential lifecycle | New operation                         | Host-only `agent-admin`; no pairing, scene or schedule verbs                               |

Only the client reads JSON files. The hub accepts declarative data and cannot read a client-selected server path.
