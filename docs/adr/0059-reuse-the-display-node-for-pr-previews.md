# ADR-059: Reuse the display node for PR previews

Status: Proposed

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
