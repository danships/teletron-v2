# ADR-059: Reuse the display node for PR previews

Status: Proposed

Use the existing hub, MySQL, local control socket, and browser renderer for each
preview. Pair one synthetic display and assign a clock scene through the
existing control API. The browser uses the renderer's existing SSE endpoint.
This exercises the product path without maintaining a separate demo server.

Reuse Thoth's Docker build, per-PR alias and forced SSH command pattern. Transfer
the image through SSH so the host needs no registry credential. Separate the
build and deployment runners, and keep the deployment workflow on the base
branch. Use Caddy for HTTPS and Docker Compose for isolated, disposable state.
