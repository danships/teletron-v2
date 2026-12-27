# ADR-059: Reuse the display node for PR previews

- Status: Proposed, amended by [ADR-078](0078-reuse-live-hub-for-preview-seeding.md) for preview seeding
- Date: 2026-12-08
- Deciders: Dan

## Context

Reviewers need a public browser preview for a trusted PR that exercises the
Slice 1 pairing, scene assignment and rendering paths with synthetic data.
Each revision needs fresh state. The existing preview host already serves
Thoth through Caddy, Traefik and the shared Docker network.

## Options considered

- Use a static renderer fixture. It would be cheap to serve, but it would
  skip actual hub startup, pairing and scene delivery.
- Run the existing hub with a disposable MySQL instance per PR. This would
  match the regular hub's database engine and require an extra service and
  readiness and teardown steps for each preview.
- Run the existing hub with SQLite on the shared preview host. SuperSave
  supports SQLite through a native driver, so one container can run the app
  with isolated file-backed state. Sharing the host reuses existing routing
  and TLS, with less isolation than a dedicated host.
- Provision a separate preview host. It would isolate preview workloads from
  Thoth and require separate infrastructure, TLS setup and ongoing maintenance.

## Decision

Use the existing hub, SuperSave repositories, local control socket and browser
renderer. PR previews use SuperSave's SQLite driver via `better-sqlite3`.
The hub synchronizes the schema before opening the control socket. Startup pairs
a synthetic display and assigns a clock scene through the control API. The
browser receives the scene through the renderer's SSE endpoint. ADR-004 still
governs the regular hub.

Reuse the existing shared Docker daemon, Caddy, Traefik, `preview-net` and
owner-managed host scripts. Run one disposable application container per PR
with its SQLite database and display cache in its writable layer. Separate the
image build from the credentialed job. Stream the image to the host's forced
SSH command and keep orchestration on `main`.

## Consequences

- Preview revisions exercise the regular application paths and start with a
  fresh database and display cache. Reviewers may see a brief interruption
  while the host replaces a container.
- The image must build the native SQLite addon for its runtime. Preview smoke
  checks exercise SQLite, so MySQL-specific behavior still needs MySQL tests.
- The preview and Thoth share host resources. Restrict deployment to trusted
  contributors, and revisit a dedicated host if resource contention or
  stronger isolation becomes a requirement.
