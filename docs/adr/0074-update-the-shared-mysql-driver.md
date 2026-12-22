# ADR-074: Update the shared MySQL driver

- Status: Proposed
- Date: 2026-12-22
- Deciders: Dan

## Context

The hub supplies its pinned `mysql2` dependency to SuperSave as an optional peer.
GitHub lists `3.25.0` as the patched release for
[GHSA-f763-mv98-7rv9](https://github.com/advisories/GHSA-f763-mv98-7rv9).

## Options considered

- Update the pinned driver and let pnpm bind SuperSave's peer to that version.
- Add a workspace override. The existing peer relationship already lets both
  production paths share one version.
- Change the application's database access. That would expand the change across
  callers and leave the affected dependency in the production graph.

## Decision

Pin `mysql2` to `3.25.0` in the hub and regenerate the lockfile with the existing
release age policy. Verify the driver version on both production dependency paths.

## Consequences

The hub and SuperSave share the patched driver. The existing production audit
and MySQL integration suite verify the update.
