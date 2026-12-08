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
   Create a Teletron-only SSH account. On a trusted workstation, generate a
   dedicated Ed25519 key pair in a private directory. Use an empty passphrase
   for this key so GitHub Actions can authenticate in batch mode. Install only
   the public key in the account's `authorized_keys`. Restrict it with
   `restrict,command="/usr/bin/sudo -n --preserve-env=SSH_ORIGINAL_COMMAND /opt/teletron-preview/host.sh"`
   and allow that exact script without arguments through sudo with
   `SSH_ORIGINAL_COMMAND` preserved. Give the account no general sudo or
   Docker access. The command accepts only `deploy PR SHA` (image on stdin)
   and `teardown PR`. Install updates to these two host files from reviewed
   commits on `main`.
5. In [GitHub environment settings](https://github.com/danships/teletron-v2/settings/environments),
   confirm `teletron-preview` uses **Selected branches and tags** with a single
   rule of type **Branch** for `main`. Complete these inputs after provisioning
   the host. Store all four at environment scope.

   | Name                              | Value                                                                                         |
   | --------------------------------- | --------------------------------------------------------------------------------------------- |
   | `TELETRON_PREVIEW_VM_HOST`        | Variable with the owner-confirmed SSH hostname or IP reachable from GitHub runners on port 22 |
   | `TELETRON_PREVIEW_VM_USER`        | Variable with the dedicated SSH account name                                                  |
   | `TELETRON_PREVIEW_VM_KNOWN_HOSTS` | Variable with the verified OpenSSH `known_hosts` line for the exact hostname or IP above      |
   | `TELETRON_PREVIEW_VM_SSH_KEY`     | Environment secret with the complete private key matching the restricted public key           |

   Obtain the SSH server's public host key from the trusted host console and
   verify its SHA256 fingerprint there. Build the `known_hosts` line as
   `hostname-or-ip key-type base64-public-key`, using the same address as
   `TELETRON_PREVIEW_VM_HOST`. Confirm the SSH endpoint independently of the
   public preview HTTPS address.

   From the trusted workstation, upload the private key directly from its file
   using the authenticated GitHub CLI. Replace `path/to/private-key` with the
   local path to the dedicated key file.

   ```sh
   gh secret set TELETRON_PREVIEW_VM_SSH_KEY --repo danships/teletron-v2 \
     --env teletron-preview < path/to/private-key
   ```

   Keep the private key out of chat, PRs, logs and the host. After confirming
   the GitHub secret entry, remove the workstation copy or keep it in the
   owner's approved secure storage for recovery.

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
