# Slice 4 PR instructions

These tickets expand [Spec 004](../004-events-and-overlays.md). Start after the parent spec is approved. Copy the relevant ticket into the implementation PR description, write the listed acceptance tests first and run the targeted checks and `pnpm check`. Keep each implementation PR below 600 changed lines. Protocol and schema work inherits approval of the parent.

| PR  | Plan                                                                   | Depends on    | Acceptance tests                                       |
| --- | ---------------------------------------------------------------------- | ------------- | ------------------------------------------------------ |
| 1   | [Accept webhook events](001-webhook-events.md)                         | Spec approval | AT-EVT01                                               |
| 2   | [Bind webhook source values](002-webhook-source-values.md)             | 1             | AT-EVT02                                               |
| 3   | [Validate rules and resolve targets](003-rule-targeting.md)            | 2             | AT-EVT03 (target resolution in PR 3, delivery in PR 8) |
| 4   | [Select and time the overlay stack](004-overlay-stack.md)              | 3             | AT-EVT04                                               |
| 5   | [Negotiate overlay snapshots](005-overlay-protocol.md)                 | 2             | AT-EVT05, AT-EVT06                                     |
| 6   | [Render and expire overlays on the Pi](006-web-overlay-renderer.md)    | 5             | AT-EVT05                                               |
| 7   | [Persist rules and display policy](007-rule-storage.md)                | 3             | AT-EVT07                                               |
| 8   | [Persist overlay stacks and recover delivery](008-overlay-recovery.md) | 4, 5, 6, 7    | AT-EVT03, AT-EVT06                                     |
| 9   | [Preview and author rules in MCP](009-rule-authoring.md)               | 7, 8          | AT-EVT07                                               |
| 10  | [Read history and restore rules in MCP](010-rule-history.md)           | 9             | AT-EVT07                                               |
| 11  | [Verify the webhook-to-wall slice](011-overlay-wall.md)                | 10            | AT-EVT08                                               |

Land in table order. Webhook ingress is opt-in. Keep live rule-to-overlay dispatch disabled until its persistence and delivery path is in place. The wall demo uses fixture credentials and a test hub.
