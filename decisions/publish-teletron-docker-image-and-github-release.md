# Release image decision

The only tracked Dockerfile is `Dockerfile.preview`. It starts the synthetic,
ephemeral preview, not the normal Teletron hub. Do not select it as the release
image without a human decision. The ticket requires the existing build
configuration but does not state whether releasing a preview image is intended.

For tag validation, use SemVer and map its `+` build metadata separator to `_`
in Docker tags, which cannot contain `+`. Reject tags over Docker's 128-character
limit rather than produce an invalid image reference.

Dan directed a separate hardened production Dockerfile on Node 26. Use the hub production entry point, a non-root runtime and a multi-stage build; GHCR is the fallback because no registry is configured. The Node 24 engine declaration requires an install-time override for this explicitly requested image runtime.
