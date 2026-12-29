# Spec 004: Events and overlays

- Status: Proposed
- Roadmap slice: [4](../roadmap.md#4-events-and-overlays)
- Related ADRs: [ADR-015](../adr/0015-pushed-data-are-sources-too.md), [ADR-029](../adr/0029-overlay-priority-stack.md), [ADR-030](../adr/0030-rules-target-displays-by-address-tags-or-both.md), [ADR-034](../adr/0034-versioning-of-specs-scenes-and-rules-with-rollback.md), [ADR-048](../adr/0048-pet-events-in-the-event-bus-with-slow-escalation-and-a-ceili.md)

## Goal

A webhook shows an alert on the Pi wall display. A higher-priority alert can interrupt it, the first alert resumes if it still has time, and the wall returns to the current scheduled scene when the alerts finish. An agent can preview and manage those rules through MCP.

## Plan

[Architecture §9](../architecture.md#9-events-rules-and-overlays) governs the design. The baseline is the [Slice 3 IPC-free cutover](003-mcp-control-plane.md). [Wire proposal 001](../proposals/001-wire-protocol-draft.md) supplies input for overlay delivery. The approved slice spec will govern the wire contract.

- **Files and packages touched** — hub startup, event ingress, source cache, rule commands and repositories, display policy and sessions, MCP, shared protocol, Pi display state and web renderer, integration fixtures and operations.
- **New concepts** — a normalized event, webhook-backed latest value, versioned event-to-overlay rule, per-address display policy, and a timed overlay stack.
- **New or changed tables (protected path)** — add `rules` for current pointers and attributed version history, `display_event_policies` for tags and accepted categories per capability address, and `display_overlay_stacks` for the current overlay and bounded queue per capability address. Add empty tables. Existing nodes and scenes need no backfill.
- **New or changed protocol (protected path)** — negotiate node protocol 1.2 for webhook-bound scenes and 1.3 for overlay snapshots. Add hub-to-node `display.overlay.set` carrying the complete current overlay or an explicit clear. Extend the 1.2 scene source vocabulary with `webhook.<id>`. Existing scene, data, completion, cache and resync messages retain their meaning.
- **Dependencies** — none.
- **Reuse versus build** — reuse the hub HTTP listener, source cache, managed writes and MCP, and the Pi web components. Build the rule and priority semantics in the hub. See [Proposed ADR-081](../adr/0081-reuse-hub-paths-for-events-and-overlays.md).

### Webhook ingress and source values

The operator configures named webhook endpoints, fixed event type and category, and a secret reference for each endpoint. Each accepted POST produces one hub-assigned event ID, a hub timestamp and a typed numeric value. The hub credits the configured endpoint as origin. A caller supplies only the value. The latest value is readable as a push source by compatible scene text and big-number modules using the `value` binding. The cache updates before the event is dispatched. Before the first valid POST and after restart, the value is unavailable until published again. A post updates the cache even when no scene displays it. There is no polling. Older nodes receive a compatible scene with a local placeholder in place of each webhook module.

### Rules and targeting

A rule version contains an enabled flag, exact event type and category, a web overlay with literal text, priority, display time, expiry and optional escalation. It targets the union of explicitly listed addresses and addresses carrying any listed tag. Deduplicate addresses and intersect the result with category allowlists. Missing policies accept zero categories. Resolve tags against current configuration, without requiring rule edits when a display joins. Admit only ready displays with compatible layouts, protocol and receive limits, and report individual skips. A preview uses the same checks against a sample event type and category, and allocates no runtime state.

Use immutable, attributed rule versions with guarded apply and restore. Keep the latest 20 versions, versions from the last 30 days and the active version. A restore appends an attributed copy and activates it. Disable with a new version. Rule edits apply to later events. A policy edit rechecks accepted categories and the original selectors for existing overlays at that address and removes entries that no longer qualify.

### Timing and recovery

The hub owns one current overlay and one waiting queue per address. Higher effective priority interrupts immediately. Equal or lower priority waits. Among equally ranked waiting entries, use original admission order. Interrupted entries return to the queue with their unspent display time. Absolute expiry runs from event acceptance and continues through interruption and downtime. An optional interval and ceiling increase the priority of entries that have never been shown. Reconsider the winner on each escalation boundary as well as on arrival and expiry. Once first shown, an entry keeps its effective priority.

The base playlist, data subscriptions and module completion continue under the overlay. Clearing reveals the scene currently selected by the scheduler. The browser independently hides an overlay at its deadline. Store only the base scene in the node's disk cache. On reconnect or resync the hub sends the current overlay snapshot, including an explicit clear when empty. On hub restart, restore the committed stack, deduct elapsed time from the previously active overlay, drop expired entries and select any replacement at recovery time. Waiting entries spend no display time while the hub is down. Missed events are never replayed.

## PR Plan

Follow the [numbered implementation tickets](004-events-and-overlays/README.md) after spec approval. Each PR starts with its acceptance tests, runs targeted verification and `pnpm check`, and stays below 600 changed lines under the repo counter. Approval covers the planned protocol and hub schema changes.

## Non-goals

- Overlay merge, regions, live overlay data bindings, animations, dismissal input and pixel layouts.
- General event history or durable event replay, additional event producers, rule-triggered actions and arbitrary expressions.
- Remote webhook provisioning, arbitrary schemas, source history, scheduled predicates over webhook values and agent-defined pull sources.

## Acceptance Tests

- [ ] **AT-EVT01:** A valid webhook normalizes one event and updates the latest source value before rule dispatch. Invalid credentials, malformed, oversized and throttled requests produce neither change.
- [ ] **AT-EVT02:** A subscribed 1.2 display shows the latest webhook value on activation and receives updates while visible. A 1.0 or 1.1 peer stays on compatible scenes, and posting produces no fetch or traffic to unrelated displays.
- [ ] **AT-EVT03:** Matching rules deliver once per eligible address when selectors overlap. Wrong event type or category, missing policy, offline display, old peer and incompatible layout or frame are skipped. A newly tagged display joins without editing the rule.
- [ ] **AT-EVT04:** Higher priority interrupts, equal priority waits, the interrupted overlay resumes for its remaining time, and absolute expiry drops active and queued entries. Waiting escalation respects its ceiling and queue overflow follows a deterministic bound.
- [ ] **AT-EVT05:** Overlay snapshots are isolated from scene and data state. An overlay clears locally at its deadline even when disconnected. Clearing reveals the current scheduled scene. Old sessions, duplicate frames and replay cannot extend or restore stale overlays.
- [ ] **AT-EVT06:** Restart and reconnect recover only current eligible state, including explicit clear. A failed stack commit leaves the prior visible state authoritative. Category removal clears newly ineligible entries and an old peer receives no overlay frames.
- [ ] **AT-EVT07:** Authenticated MCP previews, applies, disables and restores rules and sets display policy. Preview produces no writes or timers. Competing writes conflict, invalid specs are rejected, and history preserves attribution, retention and rollback provenance.
- [ ] **AT-EVT08:** On a test hub the scheduled Pi wall shows a webhook source value, a routine alert, its higher-priority interruption and its resume, then the current scheduled scene. A second display that excludes the alert category keeps showing its base scene. Repeat with a socket loss and hub restart, and record fixture and physical wall evidence separately.

## Shortcuts

- **Full-web overlay with literal text** — exercises priority and recovery with the existing text component. Revisit when another layout or dynamic overlay content has a concrete use.
- **Latest webhook value in memory** — the producer sends a new value after restart. Persisting source values and history belongs in the source/history slice.
- **Exact event matching** — the wall demo needs type and category. Use the existing CEL decision if a later rule needs expressions.
