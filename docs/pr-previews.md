# Teletron PR previews

The preview shows the current browser renderer with a seeded clock. Its URL
stays at `https://teletron-pr-N.preview.dbgdan.com` for the life of PR N.
The page is public and the hub, MySQL and control socket are private to the
preview stack. Each revision starts with a fresh database and display cache.
The GitHub workflow posts the link after checking the public HTTPS response and
its deployed revision. Closing the PR removes its route, containers, network,
database volume and local images.

The regular CI validates the Docker image without host access. The deployment
workflow runs from `main` when a trusted same-repository PR opens, updates or
reopens. It builds and smoke-tests the exact head on a runner with read-only
repository access. A separate runner sends the image to the restricted host
command. The first deployment requires the workflow on `main`.

## Host setup for the preview owner

1. Confirm the shared Caddy server for `*.preview.dbgdan.com` may serve the
   Teletron hostname prefix. The wildcard currently resolves through
   `web03.daangemist.nl` and serves HTTPS. Add
   the contents of `scripts/preview/edge.caddy` inside the existing wildcard
   site, alongside Thoth's handlers and before the fallback. Retain the
   existing TLS settings and verify the shared Caddy config before reloading
   it. Preview deployments reload only the separate Teletron proxy.
2. Provide a Docker daemon dedicated to Teletron at
   `/run/teletron-preview/docker.sock`. Use a separate rootless daemon with a
   dedicated OS account on a shared host. Restrict its networks from private
   services, host loopback and other tenants while permitting the Caddy
   upstream connection. Prevent the SSH account and preview containers from
   accessing Thoth's daemon, credentials or application services. Install the
   Docker Compose v2 plugin, `openssl`, `flock`, and the Caddy CLI for the
   host command. The first deployment pulls `mysql:8.4` into that daemon.
3. Install `scripts/preview/Caddyfile` as `/opt/teletron-preview/Caddyfile`.
   Create `/etc/caddy/teletron-previews` owned by root with mode `0755` for
   the generated routes. Run a separate Caddy service under a dedicated
   user with `RuntimeDirectory=teletron-preview-caddy`,
   `RuntimeDirectoryMode=0700` and
   `ExecStart=/usr/bin/caddy run --config /opt/teletron-preview/Caddyfile`.
   This proxy listens on loopback port 8765 and has a private admin socket.
4. Install `scripts/preview/host.sh` as
   `/opt/teletron-preview/host.sh` (root-owned, mode `0755`) and
   `scripts/preview/compose.yaml` alongside it (root-owned, mode `0644`).
   Create a Teletron-only SSH account and key. Restrict its public key with
   `restrict,command="/usr/bin/sudo -n --preserve-env=SSH_ORIGINAL_COMMAND /opt/teletron-preview/host.sh"`
   and allow that exact script without arguments through sudo with
   `SSH_ORIGINAL_COMMAND` preserved. Give the account no general sudo or
   Docker access. The command accepts only `deploy PR SHA` (image on stdin)
   and `teardown PR`. Install updates to these two host files from reviewed
   commits on `main`.
5. Create the `teletron-preview` GitHub Actions environment. Use the **Selected
   branches and tags** policy with the branch `main` exclusively, and keep the
   deployment key at environment scope. Set these environment variables and
   secret.

   | Name                              | Value                                                           |
   | --------------------------------- | --------------------------------------------------------------- |
   | `TELETRON_PREVIEW_VM_HOST`        | Owner-confirmed SSH host                                        |
   | `TELETRON_PREVIEW_VM_USER`        | Dedicated SSH account                                           |
   | `TELETRON_PREVIEW_VM_KNOWN_HOSTS` | Verified SSH host key in OpenSSH known_hosts format             |
   | `TELETRON_PREVIEW_VM_SSH_KEY`     | Private half of the Teletron-only key, as an environment secret |

6. After the workflow is on `main`, open a disposable trusted same-repository
   PR. Verify the page and advancing clock, push another commit and confirm
   the same URL with the new `X-Teletron-Preview-Revision` response header,
   then close the PR and confirm the URL returns `404`. Check a Thoth
   hostname before and after the Caddy change.

The host runs one replica per PR. A replacement becomes routable only after its
database, pairing, scene assignment and renderer stream pass health checks.
Rerun a failed deployment against the current PR head. A rerun for an outdated
head or a close event for a reopened PR is skipped.

## Local verification

```sh
docker build -f Dockerfile.preview -t teletron-preview:smoke .
bash scripts/preview/smoke.sh
```

The smoke check starts a disposable Compose stack, checks the HTML, browser
assets and live scene over SSE, and removes its state on exit.
