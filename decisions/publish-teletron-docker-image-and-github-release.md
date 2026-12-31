# Release image decision

The only tracked Dockerfile is `Dockerfile.preview`. It starts the synthetic,
ephemeral preview, not the normal Teletron hub. Do not select it as the release
image without a human decision. The ticket requires the existing build
configuration but does not state whether releasing a preview image is intended.

For tag validation, use SemVer and map its `+` build metadata separator to `_`
in Docker tags, which cannot contain `+`. Reject tags over Docker's 128-character
limit rather than produce an invalid image reference.
