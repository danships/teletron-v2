# S4-PR3 — Validate rules and resolve targets

- Parent spec: [Spec 004](../004-events-and-overlays.md)
- Slice PR: 3
- Ticket type: Story

## Overview

Define the rule and policy documents and a shared resolver for runtime and preview.

## Implementation Steps

1. [ ] Test matching, address/tag union, deduplication, category opt-in, unsupported displays and safe skip reasons.
2. [ ] Define a closed rule document with enabled flag, exact type/category, overlay `{target:'web',text}`, selectors and timing. Use the existing identifier convention for types, categories and tags, allowing dot-separated event types. Cap text at 256 characters, each selector and policy list at 32 entries, and rules at 64 active IDs. Require at least one selector.
3. [ ] Resolve addresses from current display policy and readiness. Check the granted web layout, overlay protocol support and negotiated JSON limit. Return eligible addresses and sanitized skip reasons. Iterate matched rules by ID and targets by address for deterministic admission order.

## Acceptance Tests Covered

- AT-EVT03 (target resolution in PR 3, delivery in PR 8)

## Verification

Run the targeted checks above and `pnpm check`.

## Edge Cases and Security

Keep the resolver independent of ingress. Blank configurations admit no events. An incompatible target is skipped without preventing delivery to eligible displays.
