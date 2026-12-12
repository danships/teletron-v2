# Spec 002: Scheduling

- Status: Proposed
- Roadmap slice: [2](../roadmap.md#2-scheduling)
- Related ADRs: [ADR-026](../adr/0026-one-expression-language.md),
  [ADR-027](../adr/0027-playlist-entries-with-conditions-and-dynamic-durations-fallb.md),
  [ADR-028](../adr/0028-named-schedules-by-time-range-and-weekday-first.md)

## Goal

A paired Pi web display changes its playlist by weekday and time of day. It
rotates eligible scenes for bounded durations and shows a fallback clock when no
entry qualifies. The hub decides what to display and the Pi keeps rendering the
last cached scene through a hub outage.

## Plan

The [roadmap](../roadmap.md#2-scheduling), [architecture sections 7–8](../architecture.md#7-modules-and-rendering)
and accepted ADRs above define the slice. The implementation choices below are
proposed for Dan's approval. The baseline is the merge of [PR #20](https://github.com/danships/teletron-v2/pull/20)
at `e77d3c3c3dcf5c9901cd10e25d2b94e3e5911c0e` and the twelve
[Spec 001 PR plans](001-hub-and-first-display/README.md).

### Shipped baseline

- `scene.apply` uses local IPC and the single hub write queue. Scene history is
  immutable and the node document holds each web instance's saved assignment
  and display revision. Static displays continue to use that path.
- The hub sends `display.scene.set` and versioned data updates, serves resync,
  and restores state before `session.ready`. It validates frames against the
  hub cap and the last authenticated display limit.
- The pull-source runner serves cached Open-Meteo and YouTube values and
  fetches for visible scenes on ready displays. The Pi renders over loopback
  SSE, keeps an on-disk cache and runs its clock while offline.

### Proposed design

- **Files and packages touched** — hub scheduling, scene repository, local
  control, sessions, sources and SuperSave schemas. Shared protocol and Pi
  node/renderer work is confined to the completion mode. Extend the example
  scenes, first-display operational guidance and integration fixtures.
- **New concepts** — per-address configuration with one IANA time zone, named
  weekday windows mapped to named ordered playlists, and one required
  fallback scene. Playlist entries pin immutable web scene versions. All
  duration modes have positive millisecond bounds. The hub records the
  effective assignment separately from scene content versions.
- **Tables and documents** — extend the SuperSave `nodes` document with
  optional per-instance versioned scheduling configuration. Store the
  effective assignment and monotonic delivery revision in the existing
  assignment slot. Keep the saved candidate separate from the active config
  version. Reuse `scenes` for staged scene versions. Validate
  references in the single-writer queue and retain versions referenced by
  effective assignments or retained scheduling configurations.
- **Protocol** — retain current scene/data/ready/resync messages. Propose
  protocol 1.1 with an optional completion module ID on `display.scene.set`
  and a node-to-hub `display.scene.done` carrying address, scene revision and
  module ID. A 1.1 node accepts a negotiated 1.0 welcome from a 1.0 hub and
  follows the 1.0 message contract. A 1.1 hub also negotiates 1.0 with a 1.0
  node and uses the timed maximum for a done entry. Test both upgrade orders.
  The first completion fixture would use existing web components and a
  local timer.
- **Dependencies and reuse** — see [proposed ADR-062](../adr/0062-reuse-slice-1-delivery-for-scheduling.md).
  Prefer native time/zone APIs, existing Zod/SuperSave, and one small expression
  library after verification. Package selection stays open.

### Selection and recovery

- Use local start-inclusive, end-exclusive windows. Split overnight windows
  and reject overlaps per display. Match repeated local minutes during
  fall-back and skip nonexistent spring-forward minutes. A window change
  preempts the previous playlist and starts from its first entry.
- Scan at most one pass from the next playlist position. Missing, stale or
  invalid data and failed or non-boolean conditions skip the entry. Evaluate
  expression durations once per activation and clamp finite results. A failed
  duration evaluation skips the entry. Expressions read only sanitized cached
  source data and never subscribe or fetch.
- Use fallback in a gap or when all entries skip. In a matching window,
  reevaluate fallback at a bounded interval and a window boundary. A
  condition-only source may stay cold until a visible scene uses it.
- Timers run for ready displays. Recompute the current window before replay
  after reconnect and after a hub restart. Start at the first entry when the
  cursor is absent. Persist the effective assignment before publishing. A
  scheduler switch reuses the saved scene version. A fresh completion
  activation gets a higher delivery revision even if the version repeats.
  A replay of that activation keeps its revision and original hub deadline.

## PR Plan

Follow the [numbered implementation plans](002-scheduling/README.md). Independent
PRs may proceed once their listed prerequisites merge. Each PR stays under
the repo size cap, writes its acceptance tests first and runs its targeted
checks and `pnpm check`.

## Acceptance Tests

- [ ] **AT-SCH01:** Given invalid or overlapping windows, invalid references
      within a config, a missing fallback or invalid duration bounds, validation
      rejects the plan and leaves the previous configuration untouched.
- [ ] **AT-SCH02:** Given a weekday fixture including DST transitions, selection
      matches the local window at its start and stops at its end.
- [ ] **AT-SCH03:** Given a valid web scene and a granted target, staging
      returns an immutable version reference without changing the displayed scene.
- [ ] **AT-SCH04:** Given legacy and scheduled display records, saving a valid
      configuration survives restart while legacy records still load. Invalid
      targets, provider settings, scene versions and frame sizes fail safely.
- [ ] **AT-SCH05:** Given saved scheduling history, an idempotent retry leaves
      one version and pruning preserves scene versions still referenced by it.
- [ ] **AT-SCH06:** Given an active window, a fake clock advances a fixed
      playlist in order, switches at the next boundary and selects the fallback
      during gaps or when every entry is skipped.
- [ ] **AT-SCH07:** Given a live or returning display, scheduling delivers the
      effective scene at a monotonic revision with the matching snapshots; restart
      and failed delivery reconcile through the existing replay path.
- [ ] **AT-SCH08:** Given conditions and expression durations, evaluation uses
      cached inputs only. Missing, stale, invalid or failed results skip entries as
      specified and finite durations stay within bounds.
- [ ] **AT-SCH09:** Given a negotiated 1.1 session, completion round-trips with
      strict addressing and revision validation. In both upgrade orders the
      peers negotiate 1.0 and the node accepts the welcome, receives a valid
      Slice 1 scene or compatible fallback and can still use the static path.
- [ ] **AT-SCH10:** Given a done entry, the active module advances it no earlier
      than its minimum, its maximum advances it without a signal, and stale,
      duplicate or wrong-target signals cannot advance a different activation.
- [ ] **AT-SCH11:** Given a paired wall display and a saved schedule, distinct
      scheduled scenes and fallback reach the renderer across a window change,
      outage and reconnect. Cached display, local clock, lazy fetch and offline
      indicator behavior remain observable end to end.

## Non-goals

- Conditional schedules such as sunset or presence, event overlays and rules,
  background prefetch, expression transforms, source history, pixel targets,
  general-purpose browser scripting, and additional providers.
- MCP, a public control API or a scheduling UI. Slice 3 replaces the temporary
  local control path. Generic version management and rollback UI stay there.

## Shortcuts

- Reuse same-user local CLI/IPC for staging a scene and applying a schedule.
  Applying a schedule saves a candidate. Enabling it, or promoting a newer
  candidate, selects the first effective assignment in the same queued write.
  A direct `scene.apply` to an active scheduled address returns an explicit
  conflict. The proposed disable command restores a chosen static scene in
  one queued write and increases the delivery revision.
- Use a local-clock fallback in the wall fixture. A short bounded fallback retry
  lets an already subscribed source become usable.

## Open decisions and evidence

| Owner               | Decision or evidence                                                                                                                                            | Needed before        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Dan                 | Confirm time-zone ownership, window overlap and overnight policy, and restart/fallback cursor and retry behavior.                                               | S2-PR1 and S2-PR4    |
| Dan                 | Confirm pinned scene versions, the temporary activation/disable workflow and the schedule authoring limits.                                                     | S2-PR2 and S2-PR3    |
| Dan and Development | Approve the expression engine, exposed cache fields, staleness and output policy after bounded-evaluation and supply-chain evidence.                            | S2-PR6               |
| Dan and Development | Confirm the first user-visible done-module behavior and the trusted local renderer-to-node path. Verify negotiation against a released 1.0 node.                | S2-PR7 and S2-PR8    |
| Development and Dan | Verify the physical Pi/Caddy wall with non-production YouTube settings. PR #20 records fixture and TLS smoke evidence and leaves physical wall acceptance open. | S2-PR9 wall sign-off |
