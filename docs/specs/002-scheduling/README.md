# Slice 2 PR instructions

These implementation plans expand the PR ordering in [Spec 002](../002-scheduling.md).
Before coding, confirm that Spec 002 is `Approved` and the applicable
[open decisions](../002-scheduling.md#open-decisions-and-evidence) are resolved.
Copy the plan into the PR description, write its acceptance tests first and
keep the implementation below 600 changed lines.

| PR  | Plan                                                                                     | Depends on                                                                                                                  | Acceptance tests   |
| --- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| 1   | [Validate scheduling configuration](001-scheduling-config.md)                            | Spec approval                                                                                                               | AT-SCH01, AT-SCH02 |
| 2   | [Stage immutable web scene versions](002-stage-web-scenes.md)                            | Spec approval                                                                                                               | AT-SCH03           |
| 3   | [Persist versioned display schedules](003-persist-schedule-config.md)                    | [S2-PR1](001-scheduling-config.md), [S2-PR2](002-stage-web-scenes.md)                                                       | AT-SCH04, AT-SCH05 |
| 4   | [Select fixed playlist entries and deadlines](004-fixed-playlist-selection.md)           | [S2-PR1](001-scheduling-config.md)                                                                                          | AT-SCH06           |
| 5   | [Activate scheduled scenes through display sessions](005-activate-scheduled-scenes.md)   | [S2-PR3](003-persist-schedule-config.md), [S2-PR4](004-fixed-playlist-selection.md)                                         | AT-SCH07           |
| 6   | [Evaluate playlist conditions and dynamic durations](006-cached-playlist-expressions.md) | [S2-PR5](005-activate-scheduled-scenes.md)                                                                                  | AT-SCH08           |
| 7   | [Add negotiation and schema for scene completion](007-scene-completion-protocol.md)      | [S2-PR1](001-scheduling-config.md)                                                                                          | AT-SCH09           |
| 8   | [Advance bounded playlists on module completion](008-module-done-duration.md)            | [S2-PR6](006-cached-playlist-expressions.md), [S2-PR7](007-scene-completion-protocol.md)                                    | AT-SCH10           |
| 9   | [Verify the scheduled wall display](009-scheduled-wall-display.md)                       | [S2-PR3](003-persist-schedule-config.md), [S2-PR5](005-activate-scheduled-scenes.md), [S2-PR8](008-module-done-duration.md) | AT-SCH11           |

Approval of Spec 002 covers its planned protected-path changes, including
`apps/hub/src/db/schema/` in S2-PR3 and `packages/protocol/` in S2-PR7.
