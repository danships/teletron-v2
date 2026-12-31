# Blocker: release image configuration

The ticket requires publishing the Teletron image with the repository's Docker
configuration. The only Dockerfile, `Dockerfile.preview`, runs the synthetic
preview (`scripts/preview/start.mjs`) with isolated SQLite and disabled control
transports, rather than the normal Teletron hub. ADR-078 describes this split.

Please decide whether the preview image is the intended release artifact, or
supply/authorize a production Docker configuration and its expected runtime.
This decision is needed before a workflow can publish the correct image.
